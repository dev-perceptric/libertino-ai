# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A kind of approval that only exists in tests, over stickies. The app itself registers none here."""

from plane.db.models import Sticky, User
from plane.utils.approvals import ApprovalError, ApprovalKind

PATH = "plane.tests.approval_kinds.StickyKind"
OTHER_PATH = "plane.tests.approval_kinds.StrictStickyKind"


def make_sticky(owner, workspace, **fields):
    row = Sticky.objects.create(workspace=workspace, owner=owner, name="new", **fields)
    row.RECORD_TYPE = "sticky"
    return row


class StickyKind(ApprovalKind):
    """The sticky's name shows what was decided, and how often."""

    key = "sticky"
    module = "time"

    def get_records(self, ids):
        rows = Sticky.objects.select_related("owner").in_bulk(ids)
        for row in rows.values():
            row.RECORD_TYPE = "sticky"
        return rows

    def approver(self, record):
        chosen = record.logo_props.get("approver")
        return User.objects.get(pk=chosen) if chosen else None

    def card(self, record, reader):
        return {
            "title_key": "sticky.title",
            "params": {"days": 3},
            "url": f"/northside/stickies/{record.pk}/",
            "facts": [{"label_key": "sticky.reader", "value": str(reader.pk)}],
            "warnings": [],
        }

    def on_decided(self, record, state, by, note):
        record.name = f"{record.name}, {state}"
        record.description_html = note
        record.save()
        if record.color == "stuck":
            raise ApprovalError("There are only 2 days left.")


class StrictStickyKind(StickyKind):
    """Always asks, and says yes at once when nobody else can."""

    key = "strict_sticky"
    can_switch = False
    alone_is_yes = True
