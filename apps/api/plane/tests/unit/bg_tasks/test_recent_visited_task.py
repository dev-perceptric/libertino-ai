# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""``recent_visited_task`` must write the audit fields in a single INSERT.

It used to create the row and then ``save(update_fields=[...])`` again; if a
concurrent task evicted the row in between, that raised "Save with update_fields
did not affect any rows".
"""

from datetime import timedelta
from unittest import mock
from uuid import uuid4

import pytest
from django.utils import timezone

from plane.bgtasks.recent_visited_task import recent_visited_task
from plane.db.models import LastVisit, UserRecentVisit


@pytest.mark.unit
@pytest.mark.django_db
def test_new_visit_sets_audit_fields_without_second_save(workspace, create_user):
    with mock.patch.object(UserRecentVisit, "save", autospec=True, side_effect=UserRecentVisit.save) as save:
        recent_visited_task("issue", uuid4(), create_user.id, None, workspace.slug)

    visit = UserRecentVisit.objects.get(user=create_user)
    assert visit.created_by_id == create_user.id
    assert visit.updated_by_id == create_user.id
    assert save.call_count == 1


@pytest.mark.unit
@pytest.mark.django_db
class TestTheVisitBefore:
    """What someone missed starts at the visit before this one."""

    def _visit(self, workspace, user, record_id, name="issue"):
        recent_visited_task(name, record_id, user.id, None, workspace.slug)

    def _visit_again(self, workspace, user, **earlier):
        issue_id = uuid4()
        self._visit(workspace, user, issue_id)
        LastVisit.objects.filter(record_id=issue_id).update(**earlier)
        self._visit(workspace, user, issue_id)
        return LastVisit.objects.get(record_id=issue_id)

    def test_a_new_visit_keeps_the_one_before(self, workspace, create_user):
        two_days_ago = timezone.now() - timedelta(days=2)
        visit = self._visit_again(workspace, create_user, visited_at=two_days_ago)
        assert visit.previous_visited_at == two_days_ago
        assert timezone.now() - visit.visited_at < timedelta(minutes=1)

    def test_reloading_doesnt_count_as_a_visit(self, workspace, create_user):
        now = timezone.now()
        two_days_ago = now - timedelta(days=2)
        visit = self._visit_again(
            workspace, create_user, visited_at=now - timedelta(minutes=10), previous_visited_at=two_days_ago
        )
        assert visit.previous_visited_at == two_days_ago

    def test_a_first_visit_has_none_before(self, workspace, create_user):
        self._visit(workspace, create_user, uuid4())
        visit = LastVisit.objects.get()
        assert visit.previous_visited_at is None and visit.record_type == "work_item"

    def test_many_other_visits_dont_push_it_out(self, workspace, create_user):
        """The list of recent pages keeps 20. This one keeps them all."""
        first, project_id = uuid4(), uuid4()
        self._visit(workspace, create_user, first)
        self._visit(workspace, create_user, project_id, "project")
        for _ in range(25):
            self._visit(workspace, create_user, uuid4())
        assert UserRecentVisit.objects.count() == 20
        assert LastVisit.objects.filter(record_id__in=(first, project_id)).count() == 2

    def test_pages_and_views_arent_kept(self, workspace, create_user):
        self._visit(workspace, create_user, uuid4(), "page")
        assert not LastVisit.objects.exists()
