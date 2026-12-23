# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What happens to the plan when a project closes."""

# Module imports
from plane.db.models import Booking
from plane.utils.approvals import today_of
from plane.utils.closing import CloseCheck
from plane.utils.modules import module_on
from plane.utils.planning.saver import end_bookings


class PlannedBookings(CloseCheck):
    """Work planned after today. Taking care of it ends today what's running, and deletes what's later."""

    key = "bookings"
    text_key = "planning.closing"

    def _ahead(self, project, user):
        return Booking.objects.filter(project=project, last_day__gt=today_of(user))

    def count(self, record, reader):
        return self._ahead(record, reader).count() if module_on(record.workspace.slug, "planning") else 0

    def url(self, record):
        return f"/{record.workspace.slug}/planning/?project={record.id}"

    def resolve(self, record, actor):
        end_bookings(self._ahead(record, actor), today_of(actor), actor=actor)
