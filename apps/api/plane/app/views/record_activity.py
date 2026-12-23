# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The history of any record: who changed what, and when."""

# Third party imports
from rest_framework import status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import RecordActivity
from plane.utils.activity import record_model
from plane.utils.api import asked_page, person_data, refuse
from plane.utils.modules import module_is_off, module_on
from plane.utils.time_tracking import is_workspace_admin


# In place of a value someone can't read
HIDDEN = {"id": None, "name": "", "is_hidden": True}


def activity_data(row, hides=None):
    old, new = (HIDDEN if hides and hides(row.field, value) else value for value in (row.old_value, row.new_value))
    return {
        "id": str(row.id),
        # Rows of one change share this
        "event_id": str(row.event_id),
        "verb": row.verb,
        "field": row.field,
        "old": old,
        "new": new,
        "actor": person_data(row.actor),
        "at": row.created_at,
        "source": row.source,
    }


def shows_money(record, user, slug):
    if hasattr(record, "shows_money_to"):
        return record.shows_money_to(user)
    return is_workspace_admin(user, slug)


class RecordActivityEndpoint(BaseAPIView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug, record_type, record_id):
        model = record_model(record_type)
        if model is None:
            return self.not_found()
        module = getattr(model, "RECORD_MODULE", None)
        if module and not module_on(slug, module):
            raise module_is_off()
        record = model.readable_by(request.user, slug).filter(pk=record_id).first()
        if record is None:
            return self.not_found()
        rows = RecordActivity.objects.filter(workspace__slug=slug, record_type=record_type, record_id=record_id)
        if not shows_money(record, request.user, slug):
            rows = rows.filter(is_money=False)
        history = record.history_for(request.user) if hasattr(record, "history_for") else None
        hides = record.hides_from(request.user, slug) if hasattr(record, "hides_from") else None
        if history:
            rows = history.visible(rows)
        page = list(rows.select_related("actor__avatar_asset").order_by("-created_at", "id")[asked_page(request)])
        if history:
            history.clean(page)
        return Response({"total": rows.count(), "results": [activity_data(row, hides) for row in page]})

    @staticmethod
    def not_found():
        return refuse("There's nothing here that you can open.", status.HTTP_404_NOT_FOUND)
