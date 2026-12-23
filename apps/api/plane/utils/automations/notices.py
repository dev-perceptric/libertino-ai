# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Messages to the team: the ones a rule sends, and the ones about the rule itself."""

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import User
from plane.utils.notify import notify

NOTICES = {
    # key: (heading, text) of the email. The app shows its own translated text
    "failing_soon": (
        'Your rule "{rule}" failed three times in a row',
        "Have a look at what went wrong. After ten times it pauses by itself.",
    ),
    "failing": (
        'Your rule "{rule}" is paused',
        "It failed ten times in a row. See what went wrong, then turn it on again.",
    ),
    "missing": (
        'Your rule "{rule}" is paused',
        "Something it needs is gone, such as a state or a person. Pick another one, then turn it on again.",
    ),
    "too_many": (
        'Your rule "{rule}" is paused',
        "It ran more than 200 times in ten minutes. Check when it starts, then turn it on again.",
    ),
    "owner_left": (
        'The rule "{rule}" needs a new owner',
        "Its owner left the workspace, so it's paused. Open it to take it over.",
    ),
    "owner_lost_access": (
        'The rule "{rule}" needs a new owner',
        "Its owner can't do everything it does anymore, so it's paused. Open it to take it over.",
    ),
}


def workspace_admins(workspace_id):
    return User.objects.filter(
        is_active=True,
        is_bot=False,
        member_workspace__workspace_id=workspace_id,
        member_workspace__role=ROLE.ADMIN.value,
        member_workspace__is_active=True,
        member_workspace__deleted_at__isnull=True,
    ).distinct()


def rule_url(automation):
    return f"/{automation.workspace.slug}/settings/automations/{automation.id}/"


def say(receivers, automation, key, params, *, url, project_id=None, email=None):
    """A message from a rule. Nobody counts as its actor, or an owner who asked to be told would hear nothing."""
    notify(
        receivers,
        workspace=automation.workspace,
        module="automations",
        record=automation,
        text_key=f"automation_rules.{key}",
        params=params,
        url=url,
        project_id=project_id,
        email=email,
    )


def say_about(automation, key):
    """Tell whoever can fix it that a rule needs a look: its owner, or all admins when the owner is the problem."""
    if key in ("owner_left", "owner_lost_access") or automation.owner is None:
        receivers = list(workspace_admins(automation.workspace_id))
    else:
        receivers = [automation.owner]
    heading, body = NOTICES[key]
    heading = heading.replace("{rule}", automation.name)
    say(
        receivers,
        automation,
        f"notices.{key}",
        {"rule": automation.name},
        url=rule_url(automation),
        email={"subject": heading, "heading": heading, "body": body, "button": "Open the rule"},
    )
