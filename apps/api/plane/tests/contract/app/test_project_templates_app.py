# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Project templates: saving, using, copying, and who may do what."""

from datetime import date

import pytest
from django.db import IntegrityError, transaction

from plane.app.views.asset.v2 import can_modify_asset
from plane.db.models import FileAsset, ProjectTemplate, RepeatedWorkItem, RepeatRule
from plane.tests.factories import ProjectFactory, UserFactory, WorkspaceFactory, WorkspaceMemberFactory

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def ws(db):
    owner = UserFactory(first_name="Tess", last_name="Hill")
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


class TestRecords:
    def test_a_workspace_has_each_starter_once(self, ws):
        ProjectTemplate.objects.create(workspace=ws, starter="website")
        ProjectTemplate.objects.create(workspace=ws), ProjectTemplate.objects.create(workspace=ws)
        with pytest.raises(IntegrityError), transaction.atomic():
            ProjectTemplate.objects.create(workspace=ws, starter="website")

    def test_a_rule_makes_one_copy_per_date(self, ws):
        rule = RepeatRule.objects.create(
            project=ProjectFactory(workspace=ws), unit="week", weekdays=[0], starts_on=date(2027, 1, 4)
        )
        RepeatedWorkItem.objects.create(rule=rule, date=date(2027, 1, 4)).delete()
        with pytest.raises(IntegrityError), transaction.atomic():
            RepeatedWorkItem.objects.create(rule=rule, date=date(2027, 1, 4))

    def test_the_file_endpoints_refuse_a_templates_images(self, ws):
        asset = FileAsset.objects.create(
            workspace=ws,
            asset="x/y.png",
            size=1,
            is_uploaded=True,
            entity_type="PRIVATE_PROJECT_TEMPLATE",
            created_by=ws.owner,
        )
        assert asset.is_project_accessible_to(ws.owner) is False
        assert can_modify_asset(ws.owner, asset) is False
