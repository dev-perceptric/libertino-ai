# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The approval inbox, which records need a yes, who's whose manager, and who stands in."""

# Django imports
from django.db import transaction
from django.utils.functional import cached_property

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Approval, ApprovalSetting, ApprovalStandIn, ApprovalState, Workspace, WorkspaceMember
from plane.utils.activity import changes_between, record_activity
from plane.utils.api import asked_page, body, first_error, person_data, person_ref, refuse
from plane.utils.approvals import ApprovalError, Approvers, asks, decide_row, is_late, kinds, waiting
from plane.utils.client_portal import person_name
from plane.utils.modules import modules_on
from plane.utils.time_tracking import is_workspace_admin

NOT_ON_THE_TEAM = "Pick someone from your team."
MISSING = {key: NOT_ON_THE_TEAM for key in ("required", "null", "invalid")}


def waiting_for(user, slug, team):
    """What this person should answer: their turn, or an admin and it has waited too long."""

    def keep(approval):
        if user in team.of(approval.person, approval.approver):
            return True
        return is_late(approval) and user in team.admins and team.can_decide(user, approval)

    return waiting(slug, keep)


def approval_data(rules, approval, record, reader, team):
    return {
        "id": str(approval.id),
        "kind": approval.kind,
        "record_id": str(approval.record_id),
        "asked_at": approval.created_at,
        "is_late": is_late(approval),
        "person": person_data(approval.person),
        "waits_for": [person_name(user) for user in team.of(approval.person, approval.approver)],
        "card": rules.card(record, reader),
        # Send it back with the answer, as ``versions``
        "version": rules.version(record),
    }


class ApprovalsBaseView(BaseAPIView):
    @cached_property
    def team(self):
        return Approvers(self.kwargs["slug"])

    @cached_property
    def workspace(self):
        return Workspace.objects.get(slug=self.kwargs["slug"])


class ApprovalsEndpoint(ApprovalsBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        scope, page = request.query_params.get("scope", "mine"), asked_page(request)
        if scope not in ("mine", "all"):
            return refuse("Ask for your own approvals or for everyone's.")
        if scope == "mine":
            rows = waiting_for(request.user, slug, self.team)
        elif is_workspace_admin(request.user, slug):
            rows = waiting(slug)
        else:
            return refuse("Only admins see everyone's approvals.", status.HTTP_403_FORBIDDEN)
        results = [approval_data(*row, request.user, self.team) for row in rows[page]]
        return Response({"total": len(rows), "results": results})


class ApprovalCountEndpoint(ApprovalsBaseView):
    """For the number in the menu, and whether the page belongs there at all."""

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        # Most workspaces ask for nothing. This runs on every page, so they stop here
        if not kinds():
            return Response({"count": 0, "is_used": False})
        count = len(waiting_for(request.user, slug, self.team))
        return Response({"count": count, "is_used": count > 0 or self.could_be_asked(request.user, slug)})

    def could_be_asked(self, user, slug):
        on = modules_on(slug)
        if not any(rules.module in on and asks(rules, self.workspace) for rules in kinds().values()):
            return False
        return self.team.could_decide(user)


class DecideSerializer(serializers.Serializer):
    ids = serializers.ListField(
        child=serializers.UUIDField(error_messages={"invalid": "Pick what you want to answer."}),
        min_length=1,
        max_length=200,
        error_messages={
            "required": "Pick what you want to answer.",
            "null": "Pick what you want to answer.",
            "not_a_list": "Pick what you want to answer.",
            "min_length": "Pick what you want to answer.",
            "max_length": "Answer up to 200 at a time.",
        },
    )
    state = serializers.ChoiceField(
        choices=[ApprovalState.APPROVED.value, ApprovalState.SENT_BACK.value],
        error_messages={key: "Say yes or send it back." for key in ("required", "null", "invalid_choice")},
    )
    note = serializers.CharField(required=False, allow_blank=True, default="", max_length=5000)
    # What the list said about each one, by approval id. One that changed since isn't decided
    versions = serializers.DictField(child=serializers.CharField(allow_blank=True), required=False)


class ApprovalDecideEndpoint(ApprovalsBaseView):
    """Each one is decided on its own, so one that fails doesn't stop the others."""

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def post(self, request, slug):
        serializer = DecideSerializer(data=body(request))
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data, on = serializer.validated_data, modules_on(slug)
        found = dict(
            Approval.objects.filter(
                workspace__slug=slug,
                id__in=data["ids"],
                kind__in=[key for key, rules in kinds().items() if rules.module in on],
            ).values_list("id", "kind")
        )
        decided, failed, first_status = [], [], None
        for approval_id in dict.fromkeys(data["ids"]):
            try:
                if approval_id not in found:
                    raise Approval.DoesNotExist
                rows = Approval.objects.filter(pk=approval_id)
                decide_row(
                    found[approval_id],
                    rows,
                    by=request.user,
                    state=data["state"],
                    note=data["note"],
                    team=self.team,
                    version=data.get("versions", {}).get(str(approval_id)),
                )
                decided.append(str(approval_id))
                continue
            except ApprovalError as error:
                code, text, status_code = error.code, error.message, error.status
            except Approval.DoesNotExist:
                code, text, status_code = "gone", "It isn't there anymore.", status.HTTP_404_NOT_FOUND
            failed.append({"id": str(approval_id), "code": code, "error": text})
            first_status = first_status or status_code
        answer = {"decided": decided, "failed": failed}
        if not decided:
            return Response({"error": failed[0]["error"], **answer}, status=first_status)
        return Response(answer)


def stand_in_data(row):
    if row is None:
        return None
    return {
        "stand_in_id": str(row.stand_in_id),
        "name": person_name(row.stand_in),
        "first_day": row.first_day,
        "last_day": row.last_day,
    }


def team_person_data(member, stand_in=None):
    return {
        "member_id": str(member.id),
        "user_id": str(member.member_id),
        "name": person_name(member.member),
        "avatar_url": member.member.avatar_url,
        "manager_id": str(member.manager_id) if member.manager_id else None,
        "stand_in": stand_in_data(stand_in),
    }


class SwitchSerializer(serializers.Serializer):
    is_on = serializers.BooleanField()


class ApprovalSettingsEndpoint(ApprovalsBaseView):
    def shown_kinds(self, slug):
        on = modules_on(slug)
        return {key: rules for key, rules in kinds().items() if rules.module in on}

    def answer(self, slug):
        waits = [approval.kind for _, approval, _ in waiting(slug)]
        switched_on = set(
            ApprovalSetting.objects.filter(workspace__slug=slug, is_on=True).values_list("kind", flat=True)
        )
        stand_ins = {
            row.person_id: row
            for row in ApprovalStandIn.objects.filter(workspace__slug=slug).select_related("stand_in")
        }
        people = [team_person_data(row, stand_ins.get(row.member_id)) for row in self.team.members.values()]
        return Response(
            {
                "kinds": [
                    {
                        "kind": key,
                        "is_on": not rules.can_switch or key in switched_on,
                        "can_switch": rules.can_switch,
                        "waiting": waits.count(key),
                    }
                    for key, rules in self.shown_kinds(slug).items()
                ],
                "people": sorted(people, key=lambda row: row["name"].lower()),
            }
        )

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        return self.answer(slug)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        """What waits already keeps waiting when a kind is turned off."""
        kind, shown = body(request).get("kind"), self.shown_kinds(slug)
        if not isinstance(kind, str) or kind not in shown:
            return refuse("There are no approvals with that name.", status.HTTP_404_NOT_FOUND)
        if not shown[kind].can_switch:
            return refuse("This one always asks. Its own settings say when.")
        serializer = SwitchSerializer(data=request.data)
        if not serializer.is_valid():
            return refuse("Turn it on or off.")
        is_on = serializer.validated_data["is_on"]
        with transaction.atomic():
            row, _ = ApprovalSetting.objects.select_for_update().get_or_create(workspace=self.workspace, kind=kind)
            changes = changes_between({"is_on": row.is_on}, {"is_on": is_on})
            row.is_on = is_on
            row.save()
            record_activity(row, "updated", actor=request.user, changes=changes)
            if changes:
                shown[kind].on_switched(self.workspace, is_on, request.user)
        return self.answer(slug)


def stand_in_values(row):
    """A stand-in as the history shows it."""
    return {"stand_in": person_ref(row.stand_in), "first_day": row.first_day, "last_day": row.last_day}


class StandInSerializer(serializers.Serializer):
    stand_in_id = serializers.UUIDField(error_messages=MISSING)
    first_day = serializers.DateField(
        error_messages={key: "Pick the first day." for key in ("required", "null", "invalid", "datetime")}
    )
    last_day = serializers.DateField(
        error_messages={key: "Pick the last day." for key in ("required", "null", "invalid", "datetime")}
    )

    def validate(self, data):
        if data["last_day"] < data["first_day"]:
            raise serializers.ValidationError("The last day can't be before the first.")
        return data


class PersonSerializer(serializers.Serializer):
    person_id = serializers.UUIDField(required=False)


class ApprovalStandInEndpoint(ApprovalsBaseView):
    """Your own, or with ``person_id`` someone else's for admins."""

    def person_or_error(self, request, slug, data):
        serializer = PersonSerializer(data=data)
        if not serializer.is_valid():
            return None, refuse(NOT_ON_THE_TEAM)
        person_id = serializer.validated_data.get("person_id", request.user.id)
        if person_id != request.user.id and not is_workspace_admin(request.user, slug):
            return None, refuse("Only admins can do this for someone else.", status.HTTP_403_FORBIDDEN)
        if person_id not in self.team.members:
            return None, refuse(NOT_ON_THE_TEAM, status.HTTP_404_NOT_FOUND)
        return person_id, None

    def rows(self, slug, person_id):
        return ApprovalStandIn.objects.filter(workspace__slug=slug, person_id=person_id)

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        person_id, error = self.person_or_error(request, slug, request.query_params)
        if error:
            return error
        return Response({"stand_in": stand_in_data(self.rows(slug, person_id).select_related("stand_in").first())})

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def put(self, request, slug):
        person_id, error = self.person_or_error(request, slug, body(request))
        if error:
            return error
        serializer = StandInSerializer(data=request.data)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        if data["stand_in_id"] == person_id:
            return refuse("Pick someone else to stand in.")
        if data["stand_in_id"] not in self.team.members:
            return refuse(NOT_ON_THE_TEAM)
        with transaction.atomic():
            row, is_new = ApprovalStandIn.objects.select_for_update().get_or_create(
                workspace=self.workspace, person_id=person_id, defaults=data
            )
            before = stand_in_values(row)
            for field, value in data.items():
                setattr(row, field, value)
            row.save()
            changes = changes_between(before, stand_in_values(row))
            record_activity(row, "created" if is_new else "updated", actor=request.user, changes=changes)
        return Response({"stand_in": stand_in_data(row)})

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def delete(self, request, slug):
        person_id, error = self.person_or_error(request, slug, request.query_params)
        if error:
            return error
        with transaction.atomic():
            for row in self.rows(slug, person_id).select_for_update():
                record_activity(row, "deleted", actor=request.user)
                row.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ManagerSerializer(serializers.Serializer):
    manager_id = serializers.UUIDField(allow_null=True, error_messages=MISSING)


class MemberManagerEndpoint(ApprovalsBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug, pk):
        """``manager_id`` is a user, ``pk`` a workspace member. Null clears it."""
        serializer = ManagerSerializer(data=body(request))
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        manager_id = serializer.validated_data["manager_id"]
        with transaction.atomic():
            member = (
                WorkspaceMember.objects.select_for_update(of=("self",))
                .select_related("member__avatar_asset")
                .filter(workspace__slug=slug, pk=pk, is_active=True)
                .first()
            )
            if member is None:
                return refuse(NOT_ON_THE_TEAM, status.HTTP_404_NOT_FOUND)
            if member.role == ROLE.GUEST.value:
                return refuse("Guests don't have a manager.")
            if manager_id == member.member_id:
                return refuse("People can't be their own manager.")
            if manager_id and manager_id not in self.team.members:
                return refuse(NOT_ON_THE_TEAM)
            before = {"manager": person_ref(member.manager)}
            member.manager_id = manager_id
            member.save(update_fields=["manager", "updated_at"])
            changes = changes_between(before, {"manager": person_ref(member.manager)})
            record_activity(member, "updated", actor=request.user, changes=changes)
        stand_in = ApprovalStandIn.objects.filter(workspace__slug=slug, person_id=member.member_id)
        return Response(team_person_data(member, stand_in.select_related("stand_in").first()))
