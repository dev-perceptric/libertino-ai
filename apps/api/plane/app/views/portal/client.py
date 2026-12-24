# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The client portal API: the only API clients use.

Every view first resolves which companies the caller belongs to, and every work item comes
from ``visible_client_items``. The responses are built in ``plane.utils.client_portal``.
"""

# Python imports
import json
import uuid
from uuid import UUID

# Django imports
from django.conf import settings
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.db.models import Q
from django.http import HttpResponseRedirect
from django.utils import timezone
from django.utils.html import escape

# Third party imports
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.permissions import SAFE_METHODS, AllowAny
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE
from plane.app.serializers import IssueCommentSerializer, IssueCreateSerializer
from plane.app.views.base import BaseAPIView
from plane.bgtasks.client_portal_task import client_request_received
from plane.bgtasks.issue_activities_task import issue_activity
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.bgtasks.webhook_task import model_activity
from plane.db.models import (
    ClientCompany,
    ClientContact,
    ClientWorkItem,
    FileAsset,
    Intake,
    IntakeIssue,
    IssueSubscriber,
    ProjectMember,
    RequestType,
    ReviewDecision,
    ReviewRound,
    State,
    StateGroup,
    Workspace,
    WorkspaceMember,
)
from plane.db.models.intake import SourceType
from plane.settings.storage import S3Storage
from plane.utils.activity import Change, record_activity
from plane.utils.client_portal import (
    GENERAL_QUESTIONS,
    GENERAL_REQUEST_ID,
    REVIEW_COMMENT_SOURCE,
    PortalError,
    active_contacts,
    approver_names,
    can_open_file,
    clean_answers,
    comment_data,
    file_rows,
    files_data,
    is_waiting,
    item_data,
    item_detail_data,
    person_name,
    portal_settings_data,
    refuse_if_closed,
    visible_client_items,
    visible_updates,
)
from plane.utils.host import base_host
from plane.utils.path_validator import sanitize_filename
from plane.utils.portal_budget import client_planned_data
from plane.utils.registry import PORTAL_SECTIONS, load

DOWNLOAD_LINK_SECONDS = 300


def text_to_html(text):
    return f"<p>{escape(text)}</p>".replace("\r\n", "\n").replace("\n", "<br>")


def default_intake(project):
    """The project's Intake, switched on if it was off."""
    if not project.intake_view:
        project.intake_view = True
        project.save(update_fields=["intake_view"])
    intake = Intake.objects.filter(project=project).order_by("-is_default").first()
    return intake or Intake.objects.create(name=f"{project.name} Intake", project=project, is_default=True)


class PortalBaseView(BaseAPIView):
    """Resolves the caller's companies in this workspace, or answers 404.

    ``?preview=<company id>`` shows a workspace admin what that company sees. It only reads.
    """

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.workspace = Workspace.objects.filter(slug=kwargs["slug"]).first()
        if self.workspace is None:
            raise NotFound("Portal not found")
        preview = request.query_params.get("preview")
        self.is_preview = bool(preview)
        # The reader as a contact, once per company. A preview has none, so it can't do what takes a contact.
        self.contacts = []
        if self.is_preview:
            companies = ClientCompany.objects.filter(workspace=self.workspace).select_related("request_project")
            self.companies = self._preview_companies(request, companies, preview)
        else:
            self.contacts = list(
                active_contacts(request.user)
                .filter(company__workspace=self.workspace)
                .select_related("company__request_project")
                .order_by("company__name", "created_at")
            )
            self.companies = list({contact.company_id: contact.company for contact in self.contacts}.values())
        if not self.companies:
            raise NotFound({"detail": "Portal not found", **self.why_closed(request.user)})

    def why_closed(self, user):
        """For people of an archived client: signing in with another address won't help them."""
        contact = None
        if not self.is_preview:
            contacts = ClientContact.objects.filter(
                user=user, company__workspace=self.workspace, company__deleted_at__isnull=True
            )
            contact = contacts.select_related("company").first()
        return {"closed_for": contact.company.name, "workspace_name": self.workspace.name} if contact else {}

    def _preview_companies(self, request, companies, preview):
        is_admin = WorkspaceMember.objects.filter(
            workspace=self.workspace, member=request.user, role=ROLE.ADMIN.value, is_active=True
        ).exists()
        if not is_admin:
            raise NotFound("Portal not found")
        if request.method not in SAFE_METHODS:
            raise PermissionDenied("You're viewing this portal as a client. Nothing can be changed here.")
        try:
            return list(companies.filter(id=UUID(preview)))
        except ValueError:
            return []

    def has_switch(self, company_id, switch):
        """Whether ``can_approve`` or ``handles_invoices`` is on for the reader at this company. Never in a preview.

        One person can be on the list with two addresses, then either one counts.
        """
        return any(getattr(contact, switch) for contact in self.contacts if contact.company_id == company_id)

    def can_answer(self, item):
        return self.has_switch(item.company_id, "can_approve")

    @property
    def items(self):
        return visible_client_items([company.id for company in self.companies])

    def get_item(self, item_id):
        item = self.items.filter(pk=item_id).first()
        if item is None:
            raise NotFound("Request not found")
        return item

    def item_response(self, item_id, status_code=status.HTTP_200_OK):
        item = self.get_item(item_id)
        return Response(
            {
                **item_detail_data(item, self.workspace.slug),
                **client_planned_data(item, self.workspace.slug),
                "can_answer": self.can_answer(item),
                "approvers": approver_names(item.company_id),
            },
            status=status_code,
        )

    def record_activity(self, item, activity_type, requested_data, current_instance=None):
        issue_activity.delay(
            type=activity_type,
            requested_data=(json.dumps(requested_data, cls=DjangoJSONEncoder) if requested_data is not None else None),
            actor_id=str(self.request.user.id),
            issue_id=str(item.issue_id),
            project_id=str(item.project_id),
            current_instance=(
                json.dumps(current_instance, cls=DjangoJSONEncoder) if current_instance is not None else None
            ),
            epoch=int(timezone.now().timestamp()),
            notification=True,
            origin=base_host(request=self.request, is_app=True),
        )

    def add_comment(self, item, text, **extra):
        serializer = IssueCommentSerializer(data={"comment_html": text_to_html(text), "access": "EXTERNAL", **extra})
        serializer.is_valid(raise_exception=True)
        comment = serializer.save(project_id=item.project_id, issue_id=item.issue_id, actor=self.request.user)
        self.record_activity(item, "comment.activity.created", serializer.data)
        model_activity.delay(
            model_name="issue_comment",
            model_id=str(comment.id),
            requested_data={"comment_html": comment.comment_html, "access": comment.access},
            current_instance=None,
            actor_id=self.request.user.id,
            slug=self.workspace.slug,
            origin=base_host(request=self.request, is_app=True),
        )
        return comment

    def claim_files(self, asset_ids, project_id, issue_id):
        """Attach files this person just uploaded to their work item."""
        assets = FileAsset.objects.filter(
            id__in=asset_ids,
            workspace=self.workspace,
            created_by=self.request.user,
            is_uploaded=True,
            is_deleted=False,
            issue__isnull=True,
            entity_type=FileAsset.EntityTypeContext.ISSUE_ATTACHMENT,
        )
        claimed = [str(asset_id) for asset_id in assets.values_list("id", flat=True)]
        assets.update(project_id=project_id, issue_id=issue_id)
        return claimed


def request_types_for(company):
    """The request types a company can use: those for any client, and those of its own projects."""
    project_ids = list(
        company.company_projects.filter(project__archived_at__isnull=True).values_list("project_id", flat=True)
    )
    types = RequestType.objects.filter(workspace_id=company.workspace_id)
    if company.request_project_id in project_ids:
        return types.filter(Q(project__isnull=True) | Q(project_id__in=project_ids))
    return types.filter(project_id__in=project_ids)


def request_forms_for(company):
    """The forms a company can fill in: the agency's own, or a general one until it has made any."""
    forms = list(request_types_for(company))
    if forms:
        return forms
    has_project = company.company_projects.filter(
        project_id=company.request_project_id, project__archived_at__isnull=True
    ).exists()
    return [RequestType(id=GENERAL_REQUEST_ID, questions=GENERAL_QUESTIONS)] if has_project else []


class PortalListEndpoint(BaseAPIView):
    """The portals the signed-in person can open."""

    def get(self, request):
        workspaces = Workspace.objects.filter(
            id__in=active_contacts(request.user).values("company__workspace_id")
        ).order_by("name")
        return Response([portal_settings_data(workspace) for workspace in workspaces])


class PortalJoinEndpoint(BaseAPIView):
    """Opens an invitation. The emailed token names it, so the first step needs no sign-in."""

    def get_permissions(self):
        return [AllowAny()] if self.request.method == "GET" else super().get_permissions()

    def get_contact(self, slug, token):
        contact = (
            ClientContact.objects.filter(
                token=str(token or ""),
                invited_at__isnull=False,
                company__workspace__slug=slug,
                company__deleted_at__isnull=True,
                company__archived_at__isnull=True,
            )
            .select_related("company__workspace")
            .first()
        )
        if not token or contact is None:
            raise NotFound("This invitation is no longer valid. Ask the team to send you a new one.")
        return contact

    def get(self, request, slug):
        contact = self.get_contact(slug, request.query_params.get("token"))
        return Response(
            {
                "portal": portal_settings_data(contact.company.workspace),
                "company_name": contact.company.name,
                "email": contact.email,
            }
        )

    def post(self, request, slug):
        contact = self.get_contact(slug, request.data.get("token"))
        if contact.email.lower() != request.user.email.lower() and contact.user_id != request.user.id:
            return Response(
                {"error": f"This invitation is for {contact.email}. Sign in with that address to open it."},
                status=status.HTTP_403_FORBIDDEN,
            )
        with transaction.atomic():
            # Opened twice at the same moment, only the first one joins
            contact = ClientContact.objects.select_for_update().get(pk=contact.pk)
            if contact.user_id is None:
                contact.user = request.user
                contact.joined_at = timezone.now()
                contact.save(update_fields=["user", "joined_at"])
                record_activity(contact, "joined", actor=request.user)
        # A new account has no name yet, the team typed one with the invitation
        if contact.name and not request.user.first_name:
            request.user.first_name, _, request.user.last_name = contact.name.partition(" ")
            # Shown to the team on comments, where the start of an email address says very little
            request.user.display_name = contact.name
            request.user.save(update_fields=["first_name", "last_name", "display_name"])
        return Response({"slug": slug})


class PortalEndpoint(PortalBaseView):
    """What the portal shell and the request form need."""

    def get(self, request, slug):
        more = [section(self.companies, self.contacts) for section in load(PORTAL_SECTIONS)]
        return Response(
            {
                **portal_settings_data(self.workspace),
                # The pages in the menu. The last ones are there once they have something in them, each once.
                "sections": list(dict.fromkeys(["home", "requests", "files", *filter(None, more)])),
                "is_preview": self.is_preview,
                "user": {
                    "name": "" if self.is_preview else person_name(request.user),
                    "email": "" if self.is_preview else request.user.email,
                    "avatar_url": None if self.is_preview else request.user.avatar_url,
                },
                "companies": [
                    {
                        "id": str(company.id),
                        "name": company.name,
                        "request_types": [
                            {
                                "id": str(request_type.id),
                                "name": request_type.name,
                                "description": request_type.description,
                                "questions": request_type.questions,
                            }
                            for request_type in request_forms_for(company)
                        ],
                    }
                    for company in self.companies
                ],
                "file_size_limit": settings.FILE_SIZE_LIMIT,
            }
        )


class PortalItemsEndpoint(PortalBaseView):
    def get(self, request, slug):
        return Response(
            [{**item_data(item), "can_answer": self.can_answer(item)} for item in self.items.order_by("-created_at")]
        )

    def post(self, request, slug):
        company = next((c for c in self.companies if str(c.id) == str(request.data.get("company_id"))), None)
        if company is None and len(self.companies) == 1:
            company = self.companies[0]
        if company is None:
            return Response({"error": "Pick the company this is for."}, status=status.HTTP_400_BAD_REQUEST)
        wanted = str(request.data.get("request_type_id"))
        request_type = next((form for form in request_forms_for(company) if str(form.id) == wanted), None)
        if request_type is None:
            return Response({"error": "Pick what you need."}, status=status.HTTP_400_BAD_REQUEST)
        name = str(request.data.get("name") or "").strip()
        if not name:
            return Response(
                {"error": "Give your request a title.", "field": "name"}, status=status.HTTP_400_BAD_REQUEST
            )
        try:
            answers = clean_answers(request_type.questions, request.data.get("answers") or {})
        except PortalError as e:
            return Response(e.payload, status=status.HTTP_400_BAD_REQUEST)

        project = request_type.project or company.request_project
        with transaction.atomic():
            intake = default_intake(project)
            triage_state = State.triage_objects.filter(project=project).first() or State.objects.create(
                name="Triage",
                group=StateGroup.TRIAGE.value,
                project=project,
                workspace_id=project.workspace_id,
                color="#4E5355",
                sequence=65000,
                default=False,
            )
            serializer = IssueCreateSerializer(
                data={"name": name, "state_id": triage_state.id},
                context={
                    "project_id": project.id,
                    "workspace_id": project.workspace_id,
                    "default_assignee_id": project.default_assignee_id,
                    "allow_triage_state": True,
                },
            )
            if not serializer.is_valid():
                return Response(
                    {"error": "This title is too long.", "field": "name"}, status=status.HTTP_400_BAD_REQUEST
                )
            issue = serializer.save()
            IntakeIssue.objects.create(intake=intake, project=project, issue=issue, source=SourceType.IN_APP)
            item = ClientWorkItem(
                project=project,
                issue=issue,
                company=company,
                is_shared=True,
                is_request=True,
                requested_by=request.user,
                request_type_name=request_type.name,
            )
            save_answers(self, item, answers)
            admin_ids = self.subscribe_admins(project, issue)
            record_activity(item, "created", actor=request.user)
        self.record_activity(item, "issue.activity.created", {"name": issue.name})
        client_request_received.delay(str(item.id), admin_ids)
        return self.item_response(item.id, status.HTTP_201_CREATED)

    @staticmethod
    def subscribe_admins(project, issue):
        """The people who can accept the request hear about it, and about the replies."""
        admin_ids = set(
            ProjectMember.objects.filter(
                project=project, role=ROLE.ADMIN.value, is_active=True, member__is_bot=False, member__is_active=True
            ).values_list("member_id", flat=True)
        )
        IssueSubscriber.objects.bulk_create(
            [
                IssueSubscriber(
                    issue=issue, project=project, workspace_id=project.workspace_id, subscriber_id=member_id
                )
                for member_id in admin_ids
            ],
            ignore_conflicts=True,
        )
        return [str(member_id) for member_id in admin_ids]


def save_answers(view, item, answers):
    """Save the answers of a request, keeping only files the client may use in it."""
    known = set(item.client_files)
    wanted = [value for answer in answers if answer["type"] == "file" for value in answer["value"]]
    known.update(view.claim_files([value for value in wanted if value not in known], item.project_id, item.issue_id))
    for answer in answers:
        if answer["type"] == "file":
            answer["value"] = [value for value in answer["value"] if value in known]
    item.answers = answers
    item.client_files = list(dict.fromkeys([*item.client_files, *(value for value in wanted if value in known)]))
    item.save()


class PortalItemEndpoint(PortalBaseView):
    def get(self, request, slug, item_id):
        return self.item_response(item_id)

    def patch(self, request, slug, item_id):
        """Clients can fix their request until the team accepts it."""
        item = self.get_item(item_id)
        refuse_if_closed(item)
        if not (item.is_request and is_waiting(item)):
            return Response(
                {"error": "The team has already picked this up. Leave a comment to change something."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        name = str(request.data.get("name", item.issue.name) or "").strip()
        if not name or len(name) > 255:
            return Response(
                {"error": "Give your request a title of up to 255 characters.", "field": "name"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        questions = [{key: value for key, value in answer.items() if key != "value"} for answer in item.answers]
        current = {answer["id"]: answer["value"] for answer in item.answers}
        try:
            answers = clean_answers(questions, {**current, **(request.data.get("answers") or {})})
        except (PortalError, TypeError) as e:
            payload = e.payload if isinstance(e, PortalError) else {"error": "The answers are not valid."}
            return Response(payload, status=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            save_answers(self, item, answers)
            old_name = item.issue.name
            if name != old_name:
                item.issue.name = name
                item.issue.save()
        if name != old_name:
            self.record_activity(item, "issue.activity.updated", {"name": name}, {"name": old_name})
        return self.item_response(item_id)


class PortalCommentEndpoint(PortalBaseView):
    def post(self, request, slug, item_id):
        item = self.get_item(item_id)
        refuse_if_closed(item)
        text = str(request.data.get("text") or "").strip()
        if not text or len(text) > 10000:
            return Response(
                {"error": "Write a comment of up to 10,000 characters."}, status=status.HTTP_400_BAD_REQUEST
            )
        comment = self.add_comment(item, text)
        return Response(comment_data(comment, {request.user.id}, slug), status=status.HTTP_201_CREATED)


class PortalReviewEndpoint(PortalBaseView):
    def post(self, request, slug, item_id, round_id):
        """Approve a version or ask for changes. The first answer counts and can't be changed."""
        item = self.get_item(item_id)
        refuse_if_closed(item)
        if not self.can_answer(item):
            names = approver_names(item.company_id)
            message = (
                f"{' or '.join(names)} can answer this. You can leave a comment."
                if names
                else f"Nobody at {item.company.name} can approve work yet. Ask the team to turn it on for you."
            )
            return Response({"error": message}, status=status.HTTP_403_FORBIDDEN)
        decision = request.data.get("decision")
        comment = str(request.data.get("comment") or "").strip()
        if decision not in ReviewDecision.values or len(comment) > 10000:
            return Response({"error": "Approve it or ask for changes."}, status=status.HTTP_400_BAD_REQUEST)
        if decision == ReviewDecision.CHANGES and not comment:
            return Response(
                {"error": "Tell the team what to change.", "field": "comment"}, status=status.HTTP_400_BAD_REQUEST
            )
        with transaction.atomic():
            review = ReviewRound.objects.select_for_update().filter(pk=round_id, client_item_id=item.id).first()
            if review is None:
                raise NotFound("The team took this version back. Refresh the page to see where things are.")
            if review.decision:
                verb = "approved it" if review.decision == ReviewDecision.APPROVED else "asked for changes"
                return Response(
                    {"error": f"{person_name(review.decided_by)} already {verb}."}, status=status.HTTP_409_CONFLICT
                )
            review.decision = decision
            review.comment = comment
            review.decided_by = request.user
            review.decided_at = timezone.now()
            review.save()
            record_activity(review, "answered", actor=request.user, changes=[Change("decision", None, str(decision))])
            approved = decision == ReviewDecision.APPROVED
            if approved:
                # They know it's done, no email about it
                ClientWorkItem.objects.filter(pk=item.pk).update(last_notified="done")
            state_change = self.move_issue(item.issue, "completed" if approved else "started")
        summary = (
            f"Approved version {review.version}." if approved else f"Asked for changes to version {review.version}."
        )
        self.add_comment(item, f"{summary}\n{comment}".strip(), external_source=REVIEW_COMMENT_SOURCE)
        if state_change:
            old, new = state_change
            self.record_activity(item, "issue.activity.updated", {"state_id": new}, {"state_id": old})
            model_activity.delay(
                model_name="issue",
                model_id=str(item.issue_id),
                requested_data={"state_id": new},
                current_instance=json.dumps({"state_id": old}),
                actor_id=request.user.id,
                slug=slug,
                origin=base_host(request=request, is_app=True),
            )
        return self.item_response(item_id)

    @staticmethod
    def move_issue(issue, group):
        """Move the work item to the first state of a group. Returns the old and new state ids if it moved."""
        if issue.state and issue.state.group == group:
            return None
        state = State.objects.filter(project_id=issue.project_id, group=group).order_by("sequence").first()
        if state is None:
            return None
        old = str(issue.state_id)
        issue.state = state
        issue.save()
        return old, str(state.id)


class PortalUpdatesEndpoint(PortalBaseView):
    def get(self, request, slug):
        """The latest update of each project, newest first."""
        updates = visible_updates([company.id for company in self.companies]).select_related("project", "author")
        latest = updates.order_by("project_id", "-created_at").distinct("project_id")
        return Response(
            [
                {
                    "id": str(update.id),
                    "project_name": update.project.name,
                    "health": update.health,
                    "text": update.text,
                    "author": person_name(update.author),
                    "created_at": update.created_at,
                    "is_closed": update.project.archived_at is not None,
                }
                for update in sorted(latest, key=lambda update: update.created_at, reverse=True)
            ]
        )


class PortalFilesEndpoint(PortalBaseView):
    def get(self, request, slug):
        return Response(file_rows(self.items, lambda ids: files_data(ids, slug)))

    def post(self, request, slug):
        """Start an upload. With ``item_id`` the file goes to that work item, else to a request being written."""
        item = self.get_item(request.data["item_id"]) if request.data.get("item_id") else None
        if item:
            refuse_if_closed(item)
        name = sanitize_filename(request.data.get("name")) or "unnamed"
        file_type = request.data.get("type")
        try:
            size = int(request.data.get("size"))
        except (TypeError, ValueError):
            size = 0
        if file_type not in settings.ATTACHMENT_MIME_TYPES:
            return Response({"error": "This type of file can't be uploaded."}, status=status.HTTP_400_BAD_REQUEST)
        if not 0 < size <= settings.FILE_SIZE_LIMIT:
            limit = settings.FILE_SIZE_LIMIT // (1024 * 1024)
            return Response(
                {"error": f"Files can be up to {limit} MB. For bigger ones, paste a link instead."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        asset = FileAsset.objects.create(
            attributes={"name": name, "type": file_type, "size": size},
            asset=f"{self.workspace.id}/{uuid.uuid4().hex}-{name}",
            size=size,
            workspace=self.workspace,
            project_id=item.project_id if item else None,
            issue_id=item.issue_id if item else None,
            created_by=request.user,
            entity_type=FileAsset.EntityTypeContext.ISSUE_ATTACHMENT,
        )
        upload_data = S3Storage(request=request).generate_presigned_post(
            object_name=asset.asset.name, file_type=file_type, file_size=size
        )
        return Response({"upload_data": upload_data, "asset_id": str(asset.id)})


class PortalFileEndpoint(PortalBaseView):
    def patch(self, request, slug, asset_id):
        """Finish an upload."""
        asset = FileAsset.objects.filter(
            pk=asset_id,
            workspace=self.workspace,
            created_by=request.user,
            is_uploaded=False,
            entity_type=FileAsset.EntityTypeContext.ISSUE_ATTACHMENT,
        ).first()
        if asset is None:
            raise NotFound("File not found")
        item = None
        if asset.issue_id:
            item = self.items.filter(issue_id=asset.issue_id).first()
            if item is None:
                raise NotFound("File not found")
            refuse_if_closed(item)
        asset.is_uploaded = True
        asset.save(update_fields=["is_uploaded"])
        get_asset_object_metadata.delay(asset_id=str(asset.id))
        if item:
            with transaction.atomic():
                row = ClientWorkItem.objects.select_for_update().get(pk=item.pk)
                row.client_files = [*row.client_files, str(asset.id)]
                row.save(update_fields=["client_files"])
            self.record_activity(
                item, "attachment.activity.created", None, {"id": str(asset.id), "asset": asset.asset.name}
            )
        return Response(files_data([asset.id], slug)[0])

    def get(self, request, slug, asset_id):
        """Check access, then redirect to a link that stops working after a few minutes."""
        asset = FileAsset.objects.filter(
            pk=asset_id, workspace=self.workspace, is_uploaded=True, is_deleted=False
        ).first()
        if asset is None or not can_open_file(asset, self.items, request.user):
            raise NotFound("File not found")
        url = S3Storage(request=request).generate_presigned_url(
            object_name=asset.asset.name,
            expiration=DOWNLOAD_LINK_SECONDS,
            disposition="inline" if request.query_params.get("inline") else "attachment",
            filename=asset.attributes.get("name"),
            content_type=asset.attributes.get("type"),
        )
        return HttpResponseRedirect(url)
