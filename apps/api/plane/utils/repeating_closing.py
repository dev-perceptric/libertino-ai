# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What happens to repeating work when its project is closed, and when it's opened again."""

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.db.models import Project, RepeatRule
from plane.utils.activity import Change, record_activity
from plane.utils.closing import CloseCheck
from plane.utils.repeating_rules import start_again
from plane.utils.repeating_work import running_rules


class RepeatingWorkCheck(CloseCheck):
    """Work that would keep coming back in a closed project."""

    key = "repeating_work"

    def _rules(self, record):
        if not isinstance(record, Project):
            return RepeatRule.objects.none()
        return running_rules().filter(project=record)

    def count(self, record, reader):
        return self._rules(record).count()

    def url(self, record):
        return f"/{record.workspace.slug}/projects/{record.id}/overview"

    @transaction.atomic
    def resolve(self, record, actor):
        paused = []
        for rule in self._rules(record).select_for_update(of=("self",)):
            rule.paused_at = timezone.now()
            rule.save(update_fields=["paused_at", "updated_at"])
            record_activity(rule, "updated", actor=actor, changes=[Change("paused", False, True)])
            paused.append(str(rule.id))
        return paused

    def reopen(self, record, kept, actor):
        start_again(record, kept, actor=actor)
