# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""The endpoints of project templates: lists, changes, using, saving and copying, and who may do what."""

import json
from datetime import date
from unittest import mock
from uuid import uuid4

import pytest
from django.utils import timezone

from plane.bgtasks.project_template_task import build_project_task
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    FileAsset,
    Issue,
    Page,
    Profile,
    Project,
    ProjectMember,
    ProjectTemplate,
    WorkspaceMember,
)
from plane.tests.contract.app.project_template_fixtures import (
    client_for,
    make_person,
    make_project,
    other_ws,
    riverside,
    ws,
)
from plane.utils import project_template_build, project_template_store

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

WS = "/api/workspaces/northside"
BASE = f"{WS}/project-templates/"
ELSEWHERE = "/api/workspaces/elsewhere"
NOT_YOURS = "Only an admin or the person who made this template can change it."


@pytest.fixture(autouse=True)
def queue():
    """The build waits until a test runs it. What comes after it is only noted."""
    after = {name: mock.DEFAULT for name in ("copy_files", "announce_project")}
    with (
        mock.patch.object(build_project_task, "delay") as build,
        mock.patch.multiple(project_template_build, **after),
        mock.patch.object(project_template_store, "copy_files") as copy,
    ):
        yield mock.Mock(build=build, copy_files=copy)


@pytest.fixture
def admin(ws):
    return client_for(ws.owner)


@pytest.fixture
def save(riverside, admin, django_capture_on_commit_callbacks):
    def save(client=None, project=None, **body):
        body = {
            "name": "Website, our way",
            "description": "How we do it",
            "kind": "client",
            "roles": {str(riverside.maya.id): "Designer"},
            "start_date": "2027-01-04",
            **body,
        }
        url = f"{WS}/projects/{(project or riverside.project).id}/save-as-template/"
        with django_capture_on_commit_callbacks(execute=True):
            return (client or admin).post(url, body, format="json")

    return save


@pytest.fixture
def template(save):
    return ProjectTemplate.objects.get(pk=save().data["id"])


@pytest.fixture
def finish(queue, django_capture_on_commit_callbacks):
    """Run the build that a request started, and give its project."""

    def finish(response):
        assert response.status_code == 202, response.data
        with django_capture_on_commit_callbacks(execute=True):
            build_project_task(*queue.build.call_args.args)
        return Project.objects.get(pk=response.data["id"])

    return finish


def _url(template, end=""):
    return f"{BASE}{template.id}/{end}"


def _starter(key="website"):
    return ProjectTemplate.objects.get(starter=key)


class TestList:
    def test_the_first_look_brings_the_starters(self, admin, make_person):
        for client in (admin, client_for(make_person())):
            data = client.get(BASE).data
            assert data["total"] == 3
            assert [row["name"] for row in data["results"]] == ["Brand identity", "Monthly content", "Website"]
        website = data["results"][2]
        assert {**website, "id": None, "updated_at": None} == {
            "id": None, "name": "Website", "description": "From the first call to going live", "kind": "client",
            "is_starter": True, "moves_weekends": True, "archived": False,
            "roles": [
                {"id": "r1", "name": "Project lead"}, {"id": "r2", "name": "Designer"},
                {"id": "r3", "name": "Developer"}, {"id": "r4", "name": "Copywriter"},
            ],
            "counts": {"work_items": 9, "modules": 4, "pages": 0}, "days": 45, "created_by": None,
            "updated_at": None, "can_edit": False,
        }  # fmt: skip

    def test_starters_speak_the_readers_language(self, admin, ws):
        Profile.objects.update_or_create(user=ws.owner, defaults={"language": "de"})
        rows = {row["id"]: row for row in admin.get(BASE).data["results"]}
        brand = rows[str(_starter("brand_identity").id)]
        assert brand["name"] == "Markenidentität" and brand["roles"][0]["name"] == "Projektleitung"

    def test_a_saved_one(self, admin, template):
        row = admin.get(_url(template)).data
        assert (row["name"], row["is_starter"], row["created_by"]) == ("Website, our way", False, "Tess Hill")
        assert row["counts"] == {"work_items": 3, "modules": 2, "pages": 1} and row["days"] == 31
        assert row["roles"] == [{"id": "r1", "name": "Designer"}] and row["can_edit"] is True
        assert row in admin.get(BASE).data["results"]

    def test_it_pages(self, admin):
        first, second = (admin.get(BASE, {"limit": 2, "offset": offset}).data for offset in (0, 2))
        assert first["total"] == second["total"] == 3
        assert [row["name"] for row in (*first["results"], *second["results"])] == [
            "Brand identity", "Monthly content", "Website",
        ]  # fmt: skip
        for query in ({"limit": 0}, {"limit": 201}, {"offset": -1}, {"limit": "x"}):
            assert admin.get(BASE, query).status_code == 400

    def test_archived_ones_are_apart(self, admin, template):
        assert admin.patch(_url(template), {"archived": True}, format="json").data["archived"] is True
        assert [row["id"] for row in admin.get(BASE, {"archived": 1}).data["results"]] == [str(template.id)]
        assert admin.get(BASE).data["total"] == 3
        assert admin.patch(_url(template), {"archived": False}, format="json").data["archived"] is False

    def test_a_member_cant_read_what_is_inside(self, template, make_person):
        client = client_for(make_person())
        for url in (BASE, _url(template)):
            text = json.dumps(client.get(url).data, default=str)
            assert "content" not in text.replace("Monthly content", "").replace('"monthly_content"', "")
            assert "Homepage" not in text and "Riverside" not in text

    def test_the_content_stays_in_the_database(self, admin, template, django_assert_max_num_queries):
        admin.get(BASE)
        with django_assert_max_num_queries(12) as queries:
            admin.get(BASE)
        assert not any('"project_templates"."content"' in query["sql"] for query in queries.captured_queries)


class TestChanging:
    def test_only_what_is_sent_changes(self, admin, template):
        body = {"roles": [{"id": "r1", "name": " Art  director "}], "moves_weekends": False}
        row = admin.patch(_url(template), body, format="json").data
        assert row["roles"] == [{"id": "r1", "name": "Art director"}] and row["moves_weekends"] is False
        assert (row["name"], row["description"], row["kind"]) == ("Website, our way", "How we do it", "client")
        row = admin.patch(_url(template), {"name": "Site", "description": "", "kind": "internal"}, format="json").data
        assert (row["name"], row["description"], row["kind"]) == ("Site", "", "internal")
        template.refresh_from_db()
        assert template.content["roles"] == [{"id": "r1", "name": "Art director"}]
        assert len(template.content["work_items"]) == 4

    @pytest.mark.parametrize(
        "body, error",
        [
            ({"name": " "}, "Give the template a name."),
            ({"name": None}, "Give the template a name."),
            ({"name": "x" * 256}, "Keep the name under 255 characters."),
            ({"kind": "secret"}, "Something in this template isn't right. Check it and try again."),
            ({"moves_weekends": "maybe"}, "Something in this template isn't right. Check it and try again."),
            ({"roles": [{"id": "r1", "name": ""}]}, "Give every role a name."),
            (
                {"roles": [{"id": "r9", "name": "Boss"}]},
                "This role isn't in the template anymore. Load the page again.",
            ),
            ({"roles": "r1"}, "Something in this template isn't right. Check it and try again."),
        ],
    )
    def test_errors(self, admin, template, body, error):
        response = admin.patch(_url(template), body, format="json")
        assert response.status_code == 400 and response.data["error"] == error
        assert admin.get(_url(template)).data["name"] == "Website, our way"

    def test_renaming_a_starter_leaves_the_rest_in_every_language(self, admin, ws):
        admin.get(BASE)
        admin.patch(_url(_starter()), {"name": "Our website"}, format="json")
        Profile.objects.update_or_create(user=ws.owner, defaults={"language": "fr"})
        row = admin.get(_url(_starter())).data
        assert row["name"] == "Our website" and row["description"] == "Du premier appel à la mise en ligne"
        assert row["roles"][0]["name"] == "Chef de projet" and _starter().content == {}

    def test_changing_a_starters_roles_keeps_its_content_in_your_language(self, admin, ws):
        admin.get(BASE)
        Profile.objects.update_or_create(user=ws.owner, defaults={"language": "nl"})
        row = admin.patch(_url(_starter()), {"roles": [{"id": "r2", "name": "Ontwerp"}]}, format="json").data
        assert [role["name"] for role in row["roles"]] == ["Projectleider", "Ontwerp", "Ontwikkelaar", "Copywriter"]
        assert _starter().content["work_items"][0]["name"] == "Startgesprek"

    def test_emptying_a_starters_description(self, admin, ws):
        admin.get(BASE)
        row = admin.patch(_url(_starter()), {"description": ""}, format="json").data
        assert (row["name"], row["description"]) == ("Website", "") and _starter().content == {}
        # Also after it got content of its own
        row = admin.patch(_url(_starter()), {"roles": [{"id": "r2", "name": "Art"}]}, format="json").data
        assert (row["name"], row["description"]) == ("Website", "")

    def test_deleting(self, admin, template):
        image = FileAsset.objects.create(
            workspace=template.workspace, asset="x", size=1, entity_type="PRIVATE_PROJECT_TEMPLATE",
            entity_identifier=str(template.id),
        )  # fmt: skip
        assert admin.delete(_url(template)).status_code == 204
        assert admin.get(_url(template)).status_code == 404
        assert not FileAsset.objects.filter(pk=image.pk).exists()

    def test_a_starter_can_only_be_archived(self, admin):
        admin.get(BASE)
        response = admin.delete(_url(_starter()))
        assert response.status_code == 400
        assert response.data == {"error": "Archive this one instead. Then it's out of the way."}
        assert admin.patch(_url(_starter()), {"archived": True}, format="json").status_code == 200
        assert admin.get(BASE).data["total"] == 2

    def test_a_member_changes_only_their_own(self, admin, template, save, make_person, riverside):
        omar = make_person("Omar Reyes", riverside.project, project_role=20)
        client = client_for(omar)
        for response in (
            client.patch(_url(template), {"name": "Mine"}, format="json"),
            client.delete(_url(template)),
            save(client, template_id=str(template.id)),
        ):
            assert response.status_code == 403 and response.data == {"error": NOT_YOURS}
        assert client.get(_url(template)).data["can_edit"] is False
        mine = ProjectTemplate.objects.get(pk=save(client).data["id"])
        assert client.get(_url(mine)).data["can_edit"] is True
        assert client.patch(_url(mine), {"name": "Mine"}, format="json").status_code == 200
        # An admin may change everyone's
        assert admin.patch(_url(mine), {"name": "Ours"}, format="json").status_code == 200
        assert client.delete(_url(mine)).status_code == 204

    def test_changing_a_template_leaves_projects_alone(self, admin, template, finish):
        body = {"name": "Lakeside", "start_date": "2035-01-01"}
        project = finish(admin.post(_url(template, "use/"), body, format="json"))
        admin.patch(_url(template), {"name": "Other", "roles": [{"id": "r1", "name": "Other"}]}, format="json")
        admin.delete(_url(template))
        assert Issue.objects.filter(project=project).count() == 4
        assert Issue.objects.get(project=project, name="Homepage").description_html == "<p>Ask @Designer</p>"

    def test_changes_are_noted(self, admin, template):
        with mock.patch.object(project_template_store, "record_activity") as record:
            admin.patch(_url(template), {"name": "Site", "kind": "client"}, format="json")
            admin.delete(_url(template))
        updated, deleted = record.call_args_list
        assert updated.args == (template, "updated") and deleted.args == (template, "deleted")
        assert [(row.field, row.old, row.new) for row in updated.kwargs["changes"]] == [
            ("name", "Website, our way", "Site")
        ]


class TestUsing:
    @pytest.fixture
    def use(self, admin, template):
        def use(client=None, row=template, **body):
            body = {"name": "Lakeside", "start_date": "2035-01-01", **body}
            return (client or admin).post(_url(row, "use/"), body, format="json")

        return use

    def test_a_member_starts_a_project(self, use, finish, make_person):
        omar, jo = make_person(), make_person("Jo Lind")
        client = client_for(omar)
        response = use(client, roles={"r1": str(jo.id)})
        job = {"id": response.data["id"], "state": "waiting", "done": 0, "project_id": None, "error": None}
        assert response.data == {**job, "field": None, "total": response.data["total"]}
        url = f"{BASE}jobs/{job['id']}/"
        assert client.get(url).data == response.data
        project = finish(response)
        assert project.created_by == omar and project.name == "Lakeside"
        assert list(Issue.objects.get(project=project, name="Homepage").assignees.all()) == [jo]
        done = client.get(url).data
        assert done["state"] == "done" and done["project_id"] == str(project.id) and done["done"] == done["total"]

    def test_a_starter_in_your_language(self, admin, ws, finish, use):
        admin.get(BASE)
        Profile.objects.update_or_create(user=ws.owner, defaults={"language": "es"})
        project = finish(use(row=_starter()))
        assert Issue.objects.filter(project=project, name="Llamada inicial").exists()

    def test_the_weekend_switch_counts(self, admin, use, finish, template):
        assert Issue.objects.get(project=finish(use()), name="Header").target_date == date(2035, 1, 8)
        admin.patch(_url(template), {"moves_weekends": False}, format="json")
        assert Issue.objects.get(project=finish(use(name="Two")), name="Header").target_date == date(2035, 1, 6)

    @pytest.mark.parametrize(
        "body, error, field",
        [
            ({"name": " "}, "Give the project a name.", "name"),
            ({"name": None}, "Give the project a name.", "name"),
            ({"name": "A & B"}, "Project names can't have characters like & or %. Try it without them.", "name"),
            ({"name": "Riverside website"},
             "There's already a project called Riverside website. Pick another name.", "name"),
            ({"start_date": None}, "Pick a start date.", "start_date"),
            ({"start_date": "soon"}, "Pick a start date.", "start_date"),
            ({"roles": {"r1": "nobody"}},
             "Someone you picked isn't on the team anymore. Pick another person.", "roles"),
            ({"roles": {"r1": str(uuid4())}},
             "Someone you picked isn't on the team anymore. Pick another person.", "roles"),
        ],
    )  # fmt: skip
    def test_errors(self, use, queue, body, error, field):
        response = use(**body)
        assert response.status_code == 400 and response.data == {"error": error, "field": field}
        assert not queue.build.called

    def test_people_who_cant_get_work(self, use, make_person, other_ws, riverside):
        guest, left = make_person("Gina Wolf", role=5), make_person("Lee Past", is_active=False)
        for user in (guest, left, other_ws.owner, riverside.contact):
            response = use(roles={"r1": str(user.id)})
            assert response.status_code == 400 and response.data["field"] == "roles"

    def test_a_role_the_template_doesnt_have_brings_nobody_in(self, use, finish, make_person):
        project = finish(use(roles={"r7": str(make_person().id)}))
        assert ProjectMember.objects.filter(project=project).count() == 1

    def test_an_archived_template(self, admin, use, template):
        admin.patch(_url(template), {"archived": True}, format="json")
        response = use()
        assert response.status_code == 409
        assert response.data == {"error": "This template is archived. Restore it first."}

    def test_only_an_admin_links_a_client(self, use, finish, ws, make_person, riverside):
        company = ClientCompany.objects.create(workspace=ws, name="Bakery", shares_new_work=True)
        # Someone who runs projects still isn't an admin of the workspace
        member = client_for(make_person("Omar Reyes", riverside.project, project_role=20))
        response = use(member, client_id=str(company.id))
        assert response.status_code == 403 and response.data == {"error": "Ask an admin to link the client."}
        project = finish(use(client_id=str(company.id)))
        links = ClientCompanyProject.objects.filter(project=project)
        assert [link.company for link in links] == [company]
        # The template came from another client's project, and they get nothing
        assert {row.company for row in ClientWorkItem.objects.filter(project=project)} == {company}


class TestSaving:
    def test_what_there_is_to_save(self, admin, riverside, template, make_person):
        data = admin.get(f"{WS}/projects/{riverside.project.id}/save-as-template/").data
        assert data["name"] == "Riverside website" and str(data["start_date"]) == "2027-01-04"
        assert {"key": "work_items", "count": 3} in data["parts"]
        assert data["people"][0] == {
            "id": str(riverside.maya.id), "name": "Maya Cole", "role": "Designer", "work_items": 2,
        }  # fmt: skip
        assert data["templates"] == [{"id": str(template.id), "name": "Website, our way"}]
        # Someone else can't replace it
        omar = make_person("Omar Reyes", riverside.project, project_role=20)
        assert client_for(omar).get(f"{WS}/projects/{riverside.project.id}/save-as-template/").data["templates"] == []

    def test_saving(self, save, ws):
        response = save(parts=["work_items", "sub_items"], kind="internal", moves_weekends=False)
        assert response.status_code == 201
        assert response.data["counts"] == {"work_items": 3, "modules": 0, "pages": 0}
        template = ProjectTemplate.objects.get(pk=response.data["id"])
        assert (template.workspace, template.kind, template.moves_weekends) == (ws, "internal", False)
        assert template.created_by == ws.owner and len(template.content["work_items"]) == 4

    @pytest.mark.parametrize(
        "body, error",
        [
            ({"name": ""}, "Give the template a name."),
            ({"start_date": None}, "Pick a start date."),
            ({"parts": ["work_items", "hours"]}, "Something in this template isn't right. Check it and try again."),
            ({"parts": ["relations"]},
             "Sub-items, relations and repeating work need the work items. Add those too."),
            ({"roles": {"x": "Designer"}}, "Something in this template isn't right. Check it and try again."),
            ({"template_id": "x"}, "Something in this template isn't right. Check it and try again."),
        ],
    )  # fmt: skip
    def test_errors(self, save, body, error):
        response = save(**body)
        assert response.status_code == 400 and response.data["error"] == error
        assert not ProjectTemplate.objects.exists()

    def test_images_come_along_and_go_when_replaced(self, admin, save, riverside, ws, queue, finish):
        source = FileAsset.objects.create(
            workspace=ws, project=riverside.project, issue=riverside.homepage, asset=f"{ws.id}/x.png", size=1,
            is_uploaded=True, attributes={"name": "x.png"}, entity_type="ISSUE_DESCRIPTION",
        )  # fmt: skip
        html = f'<image-component src="{source.id}"></image-component>'
        Issue.objects.filter(pk=riverside.homepage.id).update(description_html=html)
        Page.objects.filter(name="Plan").update(description_html=html)

        template = ProjectTemplate.objects.get(pk=save().data["id"])
        images = FileAsset.objects.filter(entity_type="PRIVATE_PROJECT_TEMPLATE")
        assert images.count() == 2 and {row.entity_identifier for row in images} == {str(template.id)}
        assert not any(row.project_id or row.issue_id or row.page_id for row in images)
        text = json.dumps(template.content)
        assert str(source.id) not in text and all(str(row.id) in text for row in images)
        (pairs,) = queue.copy_files.delay.call_args.args
        assert {pair[0] for pair in pairs} == {source.asset.name}

        # A project made from it has images of its own
        body = {"name": "Lakeside", "start_date": "2035-01-01"}
        project = finish(admin.post(_url(template, "use/"), body, format="json"))
        item = Issue.objects.get(project=project, name="Homepage")
        assert FileAsset.objects.get(issue=item).entity_type == "ISSUE_DESCRIPTION"

        old = set(images.values_list("id", flat=True))
        response = save(template_id=str(template.id), name="Newer", parts=["work_items"])
        assert response.data["id"] == str(template.id) and response.data["name"] == "Newer"
        # A fresh query, the one above keeps its rows
        images = images.all()
        assert images.count() == 1 and not old & set(images.values_list("id", flat=True))

    def test_replacing_a_starter(self, admin, save):
        admin.get(BASE)
        response = save(template_id=str(_starter().id))
        assert response.status_code == 201
        assert response.data["is_starter"] is True and response.data["name"] == "Website, our way"
        admin.get(BASE)
        assert ProjectTemplate.objects.count() == 3

    def test_deleting_the_source_project_keeps_the_template_usable(self, admin, template, riverside, finish):
        riverside.project.delete()
        body = {"name": "Lakeside", "start_date": "2035-01-01"}
        assert (
            Issue.objects.filter(project=finish(admin.post(_url(template, "use/"), body, format="json"))).count() == 4
        )


class TestCopying:
    @pytest.fixture
    def copy(self, admin, riverside):
        def copy(client=None, **body):
            body = {"name": "Riverside copy", "start_date": "2035-01-01", **body}
            return (client or admin).post(f"{WS}/projects/{riverside.project.id}/copy/", body, format="json")

        return copy

    def test_people_come_but_no_clients(self, copy, finish, make_person, riverside, ws):
        guest = make_person("Gina Wolf", riverside.project, role=5)
        left = make_person("Lee Past", riverside.project, is_active=False)
        off = make_person("Ola Berg", riverside.project)
        ProjectMember.objects.filter(member=off).update(is_active=False)
        kim = make_person("Kim Moe", riverside.project, project_role=20)
        for user in (guest, left, off, kim):
            riverside.homepage.issue_assignee.create(project=riverside.project, assignee=user)
        project = finish(copy(keep_people=True))
        assert dict(ProjectMember.objects.filter(project=project).values_list("member", "role")) == {
            ws.owner.id: 20, riverside.maya.id: 15, kim.id: 15,
        }  # fmt: skip
        item = Issue.objects.get(project=project, name="Homepage")
        assert set(item.assignees.all()) == {riverside.maya, kim}
        # A mention stays a mention, because the person is there too
        assert str(riverside.maya.id) in item.description_html
        assert not ClientCompanyProject.objects.filter(project=project).exists()
        assert not ClientWorkItem.objects.filter(project=project).exists()
        assert project.guest_view_all_features is False

    def test_two_designers_stay_two_people(self, copy, finish, make_person, riverside):
        other = make_person("Jo Lind", riverside.project, company_role="Designer")
        riverside.launch.issue_assignee.all().delete()
        riverside.launch.issue_assignee.create(project=riverside.project, assignee=other)
        project = finish(copy())
        assert list(Issue.objects.get(project=project, name="Homepage").assignees.all()) == [riverside.maya]
        assert list(Issue.objects.get(project=project, name="Launch").assignees.all()) == [other]

    def test_without_people(self, copy, finish, ws, riverside):
        project = finish(copy(keep_people=False, parts=["work_items"], moves_weekends=False))
        assert ProjectMember.objects.get(project=project).member == ws.owner
        item = Issue.objects.get(project=project, name="Homepage")
        assert item.assignees.count() == 0 and item.description_html == "<p>Ask @Maya Cole</p>"
        assert Issue.objects.filter(project=project).count() == 3

    def test_describing(self, admin, riverside):
        data = admin.get(f"{WS}/projects/{riverside.project.id}/copy/").data
        assert data["name"] == "Riverside website" and "templates" not in data

    def test_only_an_admin_links_a_client(self, copy, finish, make_person, riverside):
        client = client_for(make_person("Omar Reyes", riverside.project, project_role=20))
        assert copy(client, client_id=str(riverside.company.id)).status_code == 403
        project = finish(copy(client_id=str(riverside.company.id)))
        assert ClientCompanyProject.objects.get(project=project).company == riverside.company

    @pytest.mark.parametrize(
        "body, error",
        [
            ({"name": ""}, "Give the project a name."),
            ({"start_date": ""}, "Pick a start date."),
            ({"name": "Riverside website"}, "There's already a project called Riverside website. Pick another name."),
            ({"parts": ["clients"]}, "Something in this project isn't right. Check it and try again."),
        ],
    )
    def test_errors(self, copy, body, error):
        response = copy(**body)
        assert response.status_code == 400 and response.data["error"] == error


class TestVisibility:
    """Who gets into a private project never depends on what else comes along."""

    @pytest.fixture(params=["copy", "template"])
    def make(self, request, riverside, admin, save, finish):
        def make(**body):
            start = {"name": "Second", "start_date": "2035-01-01"}
            if request.param == "copy":
                url = f"{WS}/projects/{riverside.project.id}/copy/"
                return finish(admin.post(url, {**start, **body}, format="json"))
            template = ProjectTemplate.objects.get(pk=save(**body).data["id"])
            return finish(admin.post(_url(template, "use/"), start, format="json"))

        return make

    @pytest.mark.parametrize("network", [0, 2])
    @pytest.mark.parametrize("body", [{}, {"parts": ["work_items", "pages"]}])
    def test_it_stays_as_private_as_the_original(self, make, riverside, make_person, body, network):
        Project.objects.filter(pk=riverside.project.pk).update(network=network)
        project = make(**body)
        assert project.network == network
        response = client_for(make_person()).post(
            "/api/users/me/workspaces/northside/projects/invitations/",
            {"project_ids": [str(project.id)]},
            format="json",
        )
        assert response.status_code == (201 if network else 403)

    def test_the_timezone_is_one_of_the_settings(self, make, riverside):
        Project.objects.filter(pk=riverside.project.pk).update(timezone="Pacific/Auckland")
        assert make().timezone == "Pacific/Auckland"

    def test_without_the_settings_it_has_the_workspaces_timezone(self, make, riverside):
        Project.objects.filter(pk=riverside.project.pk).update(timezone="Pacific/Auckland")
        assert make(parts=["work_items"]).timezone == "UTC"


class TestAccess:
    """Who gets in, and that another workspace's ids lead nowhere."""

    def _calls(self, base, template_id, project_id, job_id, **use):
        body = {"name": "New one", "start_date": "2035-01-01", **use}
        detail = f"{base}/project-templates/{template_id}/"
        return {
            "list": ("get", f"{base}/project-templates/", None),
            "detail": ("get", detail, None),
            "change": ("patch", detail, {"name": "Changed"}),
            "delete": ("delete", detail, None),
            "use": ("post", f"{detail}use/", body),
            "job": ("get", f"{base}/project-templates/jobs/{job_id}/", None),
            "describe": ("get", f"{base}/projects/{project_id}/save-as-template/", None),
            "save": ("post", f"{base}/projects/{project_id}/save-as-template/", body),
            "describe copy": ("get", f"{base}/projects/{project_id}/copy/", None),
            "copy": ("post", f"{base}/projects/{project_id}/copy/", body),
        }

    def _answers(self, user, calls):
        client = client_for(user)
        return {
            name: getattr(client, method)(url, body, format="json").status_code
            for name, (method, url, body) in calls.items()
        }

    def test_each_role(self, template, riverside, make_person, ws):
        calls = self._calls(WS, template.id, riverside.project.id, uuid4())
        guest = make_person("Gina Wolf", riverside.project, role=5)
        for user in (guest, riverside.contact):
            assert set(self._answers(user, calls).values()) == {403}
        team = {"list": 200, "detail": 200, "change": 403, "delete": 403, "use": 202, "job": 404}
        closed = {"describe": 403, "save": 403, "describe copy": 403, "copy": 403}
        for user in (make_person(), make_person("Jo Lind", riverside.project)):
            assert self._answers(user, calls) == {**team, **closed}
        # An admin of the workspace who isn't in the project
        outside_admin = make_person("Ada Fox", role=20)
        assert {name: self._answers(outside_admin, calls)[name] for name in closed} == closed
        project_admin = make_person("Kim Moe", riverside.project, project_role=20)
        opened = {"describe": 200, "save": 201, "describe copy": 200, "copy": 202}
        assert self._answers(project_admin, {name: calls[name] for name in opened}) == opened

    def test_nobody_without_a_session(self, template, riverside):
        from rest_framework.test import APIClient

        for method, url, body in self._calls(WS, template.id, riverside.project.id, uuid4()).values():
            assert getattr(APIClient(), method)(url, body, format="json").status_code == 401

    def test_two_workspaces(self, template, riverside, other_ws, ws, admin):
        started = admin.post(_url(template, "use/"), {"name": "One", "start_date": "2035-01-01"}, format="json")
        job_id = started.data["id"]
        # Someone else's ids under your own workspace
        answers = self._answers(other_ws.owner, self._calls(ELSEWHERE, template.id, riverside.project.id, job_id))
        assert answers == {
            "list": 200, "detail": 404, "change": 404, "delete": 404, "use": 404, "job": 404,
            "describe": 403, "save": 403, "describe copy": 403, "copy": 403,
        }  # fmt: skip
        # And under theirs
        answers = self._answers(other_ws.owner, self._calls(WS, template.id, riverside.project.id, job_id))
        assert set(answers.values()) == {403}
        template.refresh_from_db()
        assert template.name == "Website, our way"
        assert not ProjectTemplate.objects.filter(workspace=other_ws.workspace, name="Website, our way").exists()

    def test_someone_in_both_workspaces(self, template, riverside, other_ws, ws):
        """They may do everything in both, and still can't mix them."""
        both = other_ws.owner
        WorkspaceMember.objects.create(workspace=ws, member=both, role=20)
        ProjectMember.objects.create(project=riverside.project, member=both, role=20)
        calls = self._calls(ELSEWHERE, template.id, riverside.project.id, uuid4())
        assert self._answers(both, calls) == {
            "list": 200, "detail": 404, "change": 404, "delete": 404, "use": 404, "job": 404,
            "describe": 403, "save": 403, "describe copy": 403, "copy": 403,
        }  # fmt: skip
        theirs = ProjectTemplate.objects.filter(workspace=other_ws.workspace, starter="website").first()
        client = client_for(both)
        body = {"name": "New one", "start_date": "2035-01-01"}
        # Ids in the body belong to the wrong workspace too
        for url, extra in (
            (_url(template, "use/"), {"client_id": str(other_ws.company.id)}),
            (f"{WS}/projects/{riverside.project.id}/copy/", {"client_id": str(other_ws.company.id)}),
            (f"{WS}/projects/{riverside.project.id}/save-as-template/", {"template_id": str(theirs.id)}),
        ):
            assert client.post(url, {**body, **extra}, format="json").status_code == 404, url
        # A person who is only in the other workspace
        url = f"{ELSEWHERE}/project-templates/{theirs.id}/use/"
        response = client.post(url, {**body, "roles": {"r1": str(riverside.maya.id)}}, format="json")
        assert response.status_code == 400 and response.data["field"] == "roles"

    def test_someone_elses_job(self, admin, template, make_person):
        started = admin.post(_url(template, "use/"), {"name": "One", "start_date": "2035-01-01"}, format="json")
        url = f"{BASE}jobs/{started.data['id']}/"
        assert client_for(make_person(role=20)).get(url).status_code == 404 and admin.get(url).status_code == 200
