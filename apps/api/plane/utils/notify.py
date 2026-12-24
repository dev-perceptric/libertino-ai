# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Tell people about a record, in the app and by email."""

# Django imports
from django.db import transaction

# Module imports
from plane.app.permissions import ROLE
from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import Issue, Notification, NotificationSwitch, WorkspaceMember
from plane.utils.modules import MODULES, module_on, modules_on

# For messages that belong to no module, such as working hours. It can't be turned off as a module
WORKSPACE = "workspace"
# The keys with a row on the notification settings page. A module that notifies adds its own
NOTIFYING = (
    WORKSPACE,
    "projects",
    "clients",
    "time",
    "planning",
    "time_off",
    "budgets",
    "billing",
    "sales",
    "reports",
    "automations",
    "ai",
)


def notify(
    receivers,
    *,
    workspace,
    module: str,
    record,
    text_key: str,
    params: dict,
    url: str,
    actor=None,
    project_id=None,
    email: dict | None = None,
) -> None:
    """Tell these people (users or ids) about a record.

    Left out are the actor, guests, people who left, and everyone who switched this module's messages off.
    Nobody hears about a module that is off.

    ``text_key`` is a text in the app and ``params`` fill it in: plain texts and numbers, dates as
    ``2027-01-04``. ``url`` starts with a slash. ``email`` is ``{"subject", "heading", "body", "button"}``,
    and goes out once the change is saved. Without it, the message is in the app only.
    """
    if module != WORKSPACE and not module_on(workspace.slug, module):
        return
    ids = {str(getattr(receiver, "id", receiver)) for receiver in receivers if receiver}
    if actor:
        ids.discard(str(actor.id))
    people = set(
        WorkspaceMember.objects.filter(
            workspace=workspace,
            member_id__in=ids,
            role__gte=ROLE.MEMBER.value,
            is_active=True,
            member__is_active=True,
            member__is_bot=False,
        ).values_list("member_id", flat=True)
    )
    if not people:
        return
    switches = NotificationSwitch.objects.filter(workspace=workspace, module=module, user_id__in=people)
    off = {"in_app": set(), "email": set()}
    for switch in switches:
        for way, muted in off.items():
            if not getattr(switch, way):
                muted.add(switch.user_id)
    Notification.objects.bulk_create(
        Notification(
            workspace=workspace,
            project_id=project_id,
            receiver_id=user_id,
            triggered_by=actor,
            sender=f"module:{module}",
            entity_name=_record_name(record),
            entity_identifier=record.pk,
            title=text_key,
            data={"text_key": text_key, "params": params, "url": url},
        )
        for user_id in people - off["in_app"]
    )
    mailed = [str(user_id) for user_id in people - off["email"]]
    if email and mailed:
        transaction.on_commit(
            lambda: send_record_emails.delay(mailed, str(workspace.id), url, **email),
            robust=True,
        )


def _record_name(record):
    if isinstance(record, Issue):
        return "work_item"
    # A bulk change has no history of its own
    return getattr(record, "RECORD_TYPE", record._meta.model_name)


def hidden_senders(slug: str) -> list[str]:
    """The senders of notifications to leave out, because their module is off."""
    on = modules_on(slug)
    return [f"module:{key}" for key in MODULES if key not in on]
