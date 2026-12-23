# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Project templates: the list, changing them, starting a project from one, saving a project and copying it."""

# Django imports
from django.core.exceptions import ObjectDoesNotExist

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Project, ProjectMember, ProjectTemplate, Workspace, WorkspaceMember
from plane.utils.project_template_jobs import job_state, start_build
from plane.utils.project_template_starters import add_starters
from plane.utils.project_template_store import (
    change_template,
    content_of,
    delete_template,
    language_of,
    save_project_as_template,
    template_data,
    texts_of,
)
from plane.utils.project_templates import (
    PARTS,
    Roles,
    TemplateError,
    collect_content,
    describe_project,
    first_day,
    registered_parts,
)
from plane.utils.time_tracking import is_workspace_admin

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
NOT_YOURS = "Only an admin or the person who made this template can change it."


class Refused(Exception):
    """The caller may see this, but not do it now."""

    def __init__(self, message, status_code):
        super().__init__(message)
        self.status_code = status_code


def said(message, **others):
    """The same words for everything that can be wrong with a field."""
    kinds = ("required", "null", "blank", "invalid", "date", "datetime", "make_aware")
    return {**dict.fromkeys(kinds, message), **others}


def name_field(message):
    return serializers.CharField(
        max_length=255, error_messages=said(message, max_length="Keep the name under 255 characters.")
    )


def start_field():
    return serializers.DateField(error_messages=said("Pick a start date."))


def role_name():
    return serializers.CharField(
        max_length=80,
        error_messages=said("Give every role a name.", max_length="Keep role names under 80 characters."),
    )


def part_keys():
    return [*PARTS, *(part.key for part in registered_parts())]


class PartsField(serializers.ListField):
    """What to take along. Everything, unless the caller picks."""

    def __init__(self, **kwargs):
        super().__init__(child=serializers.CharField(), required=False, default=part_keys, max_length=100, **kwargs)

    def to_internal_value(self, data):
        parts = super().to_internal_value(data)
        if set(parts) - set(part_keys()):
            raise serializers.ValidationError("Unknown part.", code="unknown")
        return parts


class PageSerializer(serializers.Serializer):
    archived = serializers.BooleanField(default=False)
    limit = serializers.IntegerField(min_value=1, max_value=200, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)


class RoleSerializer(serializers.Serializer):
    id = serializers.CharField(max_length=20)
    name = role_name()

    def validate_name(self, value):
        return " ".join(value.split())


class TemplateSerializer(serializers.Serializer):
    name = name_field("Give the template a name.")
    description = serializers.CharField(max_length=1000, allow_blank=True, default="")
    kind = serializers.ChoiceField(choices=ProjectTemplate.Kind.choices, default=ProjectTemplate.Kind.CLIENT)
    moves_weekends = serializers.BooleanField(default=True)


class TemplateChangeSerializer(TemplateSerializer):
    archived = serializers.BooleanField(required=False)
    roles = RoleSerializer(many=True, required=False)


class SaveSerializer(TemplateSerializer):
    parts = PartsField()
    # {user id: name of their role}. Someone who isn't in here gets no role
    roles = serializers.DictField(child=role_name(), default=dict)
    # Day 1 of the template
    start_date = start_field()
    template_id = serializers.UUIDField(required=False, allow_null=True)

    def validate_roles(self, value):
        return {str(serializers.UUIDField().to_internal_value(user_id)): name for user_id, name in value.items()}


class StartSerializer(serializers.Serializer):
    name = name_field("Give the project a name.")
    start_date = start_field()
    client_id = serializers.UUIDField(required=False, allow_null=True)


class PeopleField(serializers.DictField):
    child = serializers.UUIDField(allow_null=True)

    def run_child_validation(self, data):
        try:
            return super().run_child_validation(data)
        except serializers.ValidationError:
            raise TemplateError("Someone you picked isn't on the team anymore. Pick another person.", field="roles")


class UseSerializer(StartSerializer):
    # {role id: user id}
    roles = PeopleField(default=dict)


class CopySerializer(StartSerializer):
    parts = PartsField()
    keep_people = serializers.BooleanField(default=True)
    moves_weekends = serializers.BooleanField(default=True)


# Codes of errors that were written for people. The others are in developer words
OWN_WORDS = {"required", "null", "blank", "invalid", "max_length"}


def checked(serializer, thing="template"):
    """The data, or a TemplateError about the first thing that's wrong."""
    if serializer.is_valid():
        return serializer.validated_data
    field, errors = next(iter(serializer.errors.items()))
    found = _first(errors)
    known = {row for name in ("name", "start_date") if name in serializer.fields for row in _words(serializer, name)}
    if found not in known | set(role_name().error_messages.values()):
        found = f"Something in this {thing} isn't right. Check it and try again."
    raise TemplateError(found, field=field)


def _words(serializer, name):
    return serializer.fields[name].error_messages.values()


def _first(errors):
    """The first message in the nested lists and dicts a serializer answers with."""
    while isinstance(errors, (dict, list)):
        rows = [row for row in (errors.values() if isinstance(errors, dict) else errors) if row]
        if not rows:
            return ""
        errors = rows[0]
    return str(errors)


class TemplatesBaseView(BaseAPIView):
    def handle_exception(self, exc):
        if isinstance(exc, TemplateError):
            return Response(exc.payload, status=status.HTTP_400_BAD_REQUEST)
        if isinstance(exc, Refused):
            return Response({"error": str(exc)}, status=exc.status_code)
        return super().handle_exception(exc)

    def is_admin(self, slug):
        return is_workspace_admin(self.request.user, slug)

    def get_template(self, slug, template_id, to_change=False):
        template = ProjectTemplate.readable_by(self.request.user, slug).select_related("created_by").get(pk=template_id)
        if to_change and template.created_by_id != self.request.user.id and not self.is_admin(slug):
            raise Refused(NOT_YOURS, status.HTTP_403_FORBIDDEN)
        return template

    def template_response(self, slug, template, status_code=status.HTTP_200_OK):
        user = self.request.user
        data = template_data(template, language=language_of(user), user=user, is_admin=self.is_admin(slug))
        return Response(data, status=status_code)

    def client_id(self, slug, data):
        client_id = data.get("client_id")
        if client_id and not self.is_admin(slug):
            raise Refused("Ask an admin to link the client.", status.HTTP_403_FORBIDDEN)
        return client_id

    def start(self, slug, **kwargs):
        workspace, user = Workspace.objects.get(slug=slug), self.request.user
        job_id = start_build(workspace=workspace, user=user, **kwargs)
        return Response(job_state(job_id, workspace=workspace, user=user), status=status.HTTP_202_ACCEPTED)


class ProjectTemplatesEndpoint(TemplatesBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        query = PageSerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        query = query.validated_data
        add_starters(Workspace.objects.get(slug=slug))
        rows = (
            ProjectTemplate.readable_by(request.user, slug)
            .filter(archived_at__isnull=not query["archived"])
            .select_related("created_by")
            .defer("content")
        )
        language, is_admin = language_of(request.user), self.is_admin(slug)
        # Sorted here, because the names of starters depend on who reads them
        rows = sorted(rows, key=lambda row: (texts_of(row, language)["name"].casefold(), row.created_at))
        page = rows[query["offset"] : query["offset"] + query["limit"]]
        return Response(
            {
                "results": [
                    template_data(row, language=language, user=request.user, is_admin=is_admin) for row in page
                ],
                "total": len(rows),
            }
        )


class ProjectTemplateEndpoint(TemplatesBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, template_id):
        return self.template_response(slug, self.get_template(slug, template_id))

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, template_id):
        template = self.get_template(slug, template_id, to_change=True)
        data = checked(TemplateChangeSerializer(data=request.data, partial=True))
        template = change_template(template, data, actor=request.user, language=language_of(request.user))
        return self.template_response(slug, template)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, template_id):
        delete_template(self.get_template(slug, template_id, to_change=True), actor=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class UseTemplateEndpoint(TemplatesBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, template_id):
        template = self.get_template(slug, template_id)
        if template.archived_at:
            raise Refused("This template is archived. Restore it first.", status.HTTP_409_CONFLICT)
        data = checked(UseSerializer(data=request.data), "project")
        return self.start(
            slug,
            content=content_of(template, language_of(request.user)),
            name=data["name"],
            start=data["start_date"],
            roles=data["roles"],
            moves_weekends=template.moves_weekends,
            client_id=self.client_id(slug, data),
            template_id=template.id,
        )


class ProjectBuildEndpoint(TemplatesBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, job_id):
        state = job_state(job_id, workspace=Workspace.objects.get(slug=slug), user=request.user)
        if state is None:
            raise ObjectDoesNotExist
        return Response(state)


class SaveAsTemplateEndpoint(TemplatesBaseView):
    @allow_permission([ROLE.ADMIN])
    def get(self, request, slug, project_id):
        language = language_of(request.user)
        own = {} if self.is_admin(slug) else {"created_by": request.user}
        rows = ProjectTemplate.readable_by(request.user, slug).filter(archived_at__isnull=True, **own).defer("content")
        templates = [{"id": str(row.id), "name": texts_of(row, language)["name"]} for row in rows]
        return Response(
            {
                **describe_project(Project.objects.get(pk=project_id, workspace__slug=slug)),
                "templates": sorted(templates, key=lambda row: row["name"].casefold()),
            }
        )

    @allow_permission([ROLE.ADMIN])
    def post(self, request, slug, project_id):
        project = Project.objects.get(pk=project_id, workspace__slug=slug)
        data = checked(SaveSerializer(data=request.data))
        template_id = data.get("template_id")
        template = save_project_as_template(
            project,
            data,
            parts=data["parts"],
            roles=Roles(data["roles"]),
            actor=request.user,
            template=self.get_template(slug, template_id, to_change=True) if template_id else None,
        )
        return self.template_response(slug, template, status.HTTP_201_CREATED)


def active_team(project):
    """{user id: role} of the people who can come along to a copy. Guests stay behind."""
    in_workspace = dict(
        WorkspaceMember.objects.filter(
            workspace_id=project.workspace_id, is_active=True, role__gte=ROLE.MEMBER.value
        ).values_list("member_id", "role")
    )
    in_project = ProjectMember.objects.filter(project=project, is_active=True, role__gte=ROLE.MEMBER.value)
    return {
        user_id: min(role, in_workspace[user_id])
        for user_id, role in in_project.values_list("member_id", "role")
        if user_id in in_workspace
    }


class CopyProjectEndpoint(TemplatesBaseView):
    @allow_permission([ROLE.ADMIN])
    def get(self, request, slug, project_id):
        return Response(describe_project(Project.objects.get(pk=project_id, workspace__slug=slug)))

    @allow_permission([ROLE.ADMIN])
    def post(self, request, slug, project_id):
        project = Project.objects.get(pk=project_id, workspace__slug=slug)
        data = checked(CopySerializer(data=request.data), "project")
        client_id = self.client_id(slug, data)
        team = active_team(project) if data["keep_people"] else {}
        # Distances count from the project's own first day, so everything moves by the same number of days
        content = collect_content(project, parts=data["parts"], start=first_day(project), roles=Roles.keeping(team))
        return self.start(
            slug,
            content=content,
            name=data["name"],
            start=data["start_date"],
            # Each role is a person
            roles={role["id"]: role["name"] for role in content["roles"]},
            moves_weekends=data["moves_weekends"],
            client_id=client_id,
            project_id=project.id,
            team=team,
        )
