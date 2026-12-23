# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Copying the texts, images and files of work items."""

import pytest
from django.db.models import Q

from plane.db.models import FileAsset, Issue, State
from plane.tests.factories import ProjectFactory, WorkspaceFactory
from plane.utils.work_item_copy import fresh_text, image_ids, plan_file_copies, plan_image_copies, swap_images

pytestmark = pytest.mark.unit

CHECKED = (
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">'
    '<label><input type="checkbox" checked="checked"/><span></span></label><div><p>Test the form</p></div></li></ul>'
)
BOTH = f"<p>Read this first</p>{CHECKED}<p>Then that</p>"
MENTION = '<p>Ask <mention-component id="1" entity_name="user_mention" entity_identifier="u1"></mention-component></p>'
EMBED = '<p>See</p><issue-embed-component entity_identifier="{}" entity_name="issue"></issue-embed-component>'


class TestFreshText:
    def test_checklists_start_empty(self):
        html = fresh_text(CHECKED)
        assert 'data-checked="false"' in html and "Test the form" in html
        assert 'data-checked="true"' not in html and "checked=" not in html.replace("data-checked=", "")

    def test_text_without_checklists(self):
        html = fresh_text(BOTH, keep_checklists=False)
        assert html == "<p>Read this first</p><p>Then that</p>"

    def test_checklists_without_text(self):
        html = fresh_text(BOTH, keep_text=False)
        assert html.startswith("<ul") and html.endswith("</ul>") and "Read this" not in html

    @pytest.mark.parametrize("html", [None, "", "<p></p>"])
    def test_nothing_written(self, html):
        assert fresh_text(html) == "<p></p>"

    def test_nothing_kept(self):
        assert fresh_text(BOTH, keep_text=False, keep_checklists=False) == "<p></p>"

    def test_a_mention_becomes_what_it_is_given(self):
        assert fresh_text(MENTION, mention=lambda user_id: f"@Designer {user_id}") == "<p>Ask @Designer u1</p>"
        assert "mention-component" in fresh_text(MENTION, mention=lambda user_id: None)
        assert "mention-component" in fresh_text(MENTION)

    def test_a_name_in_a_mention_is_only_text(self):
        assert "<b>" not in fresh_text(MENTION, mention=lambda user_id: "@<b>Bold</b>")

    def test_embedded_work_items_follow_their_copies(self):
        html = fresh_text(EMBED.format("old") + EMBED.format("gone"), items={"old": "new"})
        assert 'entity_identifier="new"' in html and "gone" not in html and "old" not in html
        assert 'entity_identifier="old"' in fresh_text(EMBED.format("old"))


@pytest.fixture
def ws(db):
    return WorkspaceFactory(name="Northside", slug="northside")


@pytest.fixture
def project(ws):
    return ProjectFactory(workspace=ws, name="Riverside", identifier="RIV")


@pytest.fixture
def target(ws):
    return ProjectFactory(workspace=ws, name="Next", identifier="NXT")


def _asset(project, **kwargs):
    kwargs = {"entity_type": "ISSUE_DESCRIPTION", "is_uploaded": True, **kwargs}
    return FileAsset.objects.create(
        workspace=project.workspace,
        project=project,
        asset=f"{project.workspace_id}/old-photo.png",
        attributes={"name": "photo.png", "type": "image/png", "size": 12, "extra": "x"},
        size=12,
        **kwargs,
    )


def _image(asset):
    return f'<image-component src="{asset.id}" width="35%"></image-component>'


@pytest.mark.django_db
class TestImages:
    def plan(self, html, project, target):
        return plan_image_copies(
            {"text": html},
            source=Q(workspace_id=project.workspace_id, project_id=project.id, is_uploaded=True),
            make=lambda owner: {"entity_type": "ISSUE_DESCRIPTION", "project_id": target.id},
        )

    def test_an_image_of_this_project_gets_its_own_row(self, project, target):
        old = _asset(project)
        ids, copies = self.plan(_image(old), project, target)
        new = FileAsset.objects.get(pk=ids["text"][str(old.id)])
        assert (new.project_id, new.workspace_id, new.is_uploaded) == (target.id, project.workspace_id, False)
        assert new.asset != old.asset and new.asset.name.endswith("photo.png")
        assert (new.size, new.attributes) == (12, {"name": "photo.png", "type": "image/png", "size": 12})
        assert copies == [(old.asset.name, new.asset.name, str(new.id))]

    def test_an_image_of_another_project_is_not_copied(self, project, target):
        ids, copies = self.plan(_image(_asset(target)), project, target)
        assert ids == {} and copies == []

    def test_an_image_of_another_workspace_is_not_copied(self, project, target):
        theirs = _asset(ProjectFactory(workspace=WorkspaceFactory(name="Other", slug="other")))
        ids, copies = self.plan(_image(theirs), project, target)
        assert ids == {} and copies == []

    def test_an_image_that_never_arrived_is_not_copied(self, project, target):
        ids, copies = self.plan(_image(_asset(project, is_uploaded=False)), project, target)
        assert ids == {} and copies == []

    def test_every_text_gets_its_own_image(self, project, target, django_assert_num_queries):
        old = _asset(project)
        with django_assert_num_queries(2):
            ids, copies = plan_image_copies(
                {"a": _image(old), "b": _image(old), "c": "<p>No image</p>"},
                source=Q(workspace_id=project.workspace_id, project_id=project.id),
                make=lambda owner: {"project_id": target.id, "entity_identifier": owner},
            )
        assert set(ids) == {"a", "b"} and ids["a"] != ids["b"] and len(copies) == 2
        assert FileAsset.objects.get(pk=ids["b"][str(old.id)]).entity_identifier == "b"

    def test_ids_in_a_text(self):
        real = "7f0e2c7e-4c4c-4f43-9e2f-0f6e8a1c2b3d"
        html = f'<image-component src="{real}"></image-component><image-component src="https://x.y/z.png">'
        assert image_ids(html) == {real} and image_ids(None) == set()

    def test_an_image_without_a_copy_is_removed(self):
        a, b = "7f0e2c7e-4c4c-4f43-9e2f-0f6e8a1c2b3d", "7f0e2c7e-4c4c-4f43-9e2f-0f6e8a1c2b3e"
        html = "".join(f'<image-component src="{src}"></image-component>' for src in (a, b, "https://x.y/z.png"))
        assert swap_images(f"<p>Hi</p>{html}", {a: "new"}) == (
            '<p>Hi</p><image-component src="new"></image-component>'
            '<image-component src="https://x.y/z.png"></image-component>'
        )


@pytest.mark.django_db
class TestFiles:
    def test_attachments_go_along(self, project, ws):
        State.objects.create(name="Todo", group="unstarted", project=project, workspace=ws, default=True)
        old, new, other = (Issue.objects.create(project=project, name=name) for name in ("Old", "New", "Other"))
        brief = _asset(project, entity_type="ISSUE_ATTACHMENT", issue=old)
        _asset(project, entity_type="ISSUE_ATTACHMENT", issue=other)
        _asset(project, entity_type="ISSUE_ATTACHMENT", issue=old, is_uploaded=False)
        _asset(project, entity_type="ISSUE_ATTACHMENT", issue=old, is_deleted=True)
        _asset(project, issue=old)

        copies = plan_file_copies({old.id: new.id}, project=project, actor=ws.owner)
        copy = FileAsset.objects.get(issue=new)
        assert copies == [(brief.asset.name, copy.asset.name, str(copy.id))]
        assert (copy.entity_type, copy.project_id, copy.created_by) == ("ISSUE_ATTACHMENT", project.id, ws.owner)
