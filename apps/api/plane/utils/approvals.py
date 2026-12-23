# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""One yes or no for every kind of record: who decides, and what happens then.

A module adds a class to ``registry.APPROVAL_KINDS``, calls ``ask`` when something needs a yes, and sets its
own state in ``on_decided``. The ``Approval`` row decides; the record only copies it.
"""

# Python imports
import zoneinfo
from datetime import timedelta
from functools import cached_property

# Django imports
from django.db import connection, transaction
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Approval, ApprovalSetting, ApprovalStandIn, ApprovalState, User, WorkspaceMember
from plane.utils import registry
from plane.utils.client_portal import person_name
from plane.utils.modules import modules_on
from plane.utils.notify import notify

# After this, all admins hear about it and find it in their inbox
LATE_AFTER = timedelta(days=3)


class ApprovalError(Exception):
    """The answer can't be given. ``on_decided`` may raise it to refuse; nothing is saved then."""

    status = 400
    code = "refused"

    @property
    def message(self) -> str:
        return str(self)


class NoteNeeded(ApprovalError):
    code = "note_needed"


class NotAllowed(ApprovalError):
    status = 403
    code = "not_allowed"


class AlreadyDecided(ApprovalError):
    status = 409
    code = "already_decided"


class ChangedMeanwhile(ApprovalError):
    status = 409
    code = "changed"


class ApprovalKind:
    """What a module says about its approvals. List the class in ``registry.APPROVAL_KINDS``."""

    key = ""
    module = ""
    # False: always asks, whatever the settings say
    can_switch = True
    # True: approved at once if nobody else can decide
    alone_is_yes = False
    # False: approvers aren't told about each request, and admins not about each late one
    tells_approvers = True
    # What a person changed while the approver was looking: "Marco changed this week while …"
    what = "this"

    def get_records(self, ids) -> dict:
        """The records by id, in as few queries as you can. Leave out what's deleted."""
        raise NotImplementedError

    def approver(self, record) -> User | None:
        """Who decides when the person has no manager, such as the owner of a budget."""
        return None

    def card(self, record, reader) -> dict:
        """What the inbox shows this reader: ``title_key``, ``params``, ``url``, ``facts`` and ``warnings``.

        ``facts`` are ``{"label_key", "value"}``, ``warnings`` are ``{"text_key", "params"}``. No queries here, and
        no money the reader can't see.
        """
        raise NotImplementedError

    def heading(self, record, reader) -> dict:
        """``title_key``, ``params`` and ``url`` of the card, for messages. Override it if the facts cost queries."""
        return self.card(record, reader)

    def on_decided(self, record, state, by, note) -> None:
        """Set the record's own state. Runs in the same transaction. ``state`` can also be ``withdrawn``."""
        raise NotImplementedError

    def on_switched(self, workspace, is_on, by) -> None:
        """An admin just turned this kind on or off. Runs in the same transaction."""

    def version(self, record) -> str:
        """Something that changes along with what the approver has to look at. The inbox sends it back with the
        answer, so nobody approves what changed since. No queries here. Empty: it can't change while it waits."""
        return ""


def kinds() -> dict[str, ApprovalKind]:
    return {kind.key: kind() for kind in registry.load(registry.APPROVAL_KINDS)}


def today_of(user, moment=None):
    """The date where this person is, now or at another moment."""
    try:
        zone = zoneinfo.ZoneInfo(user.user_timezone)
    except (zoneinfo.ZoneInfoNotFoundError, ValueError):
        zone = zoneinfo.ZoneInfo("UTC")
    return (moment or timezone.now()).astimezone(zone).date()


class Approvers:
    """Who decides in one workspace. Loads the team and who's away once, so asking for many people is cheap."""

    def __init__(self, workspace):
        self.slug = getattr(workspace, "slug", workspace)

    @cached_property
    def members(self) -> dict:
        rows = WorkspaceMember.objects.filter(
            workspace__slug=self.slug,
            role__gte=ROLE.MEMBER.value,
            is_active=True,
            member__is_active=True,
            member__is_bot=False,
        ).select_related("member__avatar_asset")
        return {row.member_id: row for row in rows.order_by("created_at")}

    @cached_property
    def admins(self) -> list[User]:
        return [row.member for row in self.members.values() if row.role == ROLE.ADMIN.value]

    @cached_property
    def stand_ins(self) -> dict:
        """The stand-in's id of everyone who is away today."""
        return {
            row.person_id: row.stand_in_id
            for row in ApprovalStandIn.objects.filter(workspace__slug=self.slug)
            if row.person_id in self.members
            and row.first_day <= today_of(self.members[row.person_id].member) <= row.last_day
        }

    def is_only_admin(self, user) -> bool:
        return [admin.id for admin in self.admins] == [user.id]

    def _in_charge(self, user_id, person_id) -> User | None:
        """This approver, or who stands in for them today. None if that's the person themselves or nobody."""
        for _ in range(2):
            if user_id not in self.stand_ins:
                break
            user_id = self.stand_ins[user_id]
        if user_id == person_id or user_id not in self.members or user_id in self.stand_ins:
            return None
        return self.members[user_id].member

    def _choose(self, person, first=None) -> tuple:
        """Whose turn it is, before looking at who's away, and who decides today."""
        own = self.members.get(person.id)
        for user_id in (own and own.manager_id, first and first.id):
            if user_id is None or user_id == person.id or user_id not in self.members:
                continue
            in_charge = self._in_charge(user_id, person.id)
            if in_charge:
                return self.members[user_id].member, [in_charge]
        others = [admin for admin in self.admins if admin.id != person.id]
        if not others and self.is_only_admin(person):
            return None, [person]
        here = {user.id: user for admin in others if (user := self._in_charge(admin.id, person.id))}
        # Everyone is away, and nobody stands in: it still has to wait for someone
        return None, list(here.values()) or others

    def of(self, person, first=None) -> list[User]:
        """Who decides about this person's request today: their manager, ``first``, or else all admins.

        ``first`` is who the record itself names (``ApprovalKind.approver``).
        """
        return self._choose(person, first)[1]

    def can_decide(self, user, approval) -> bool:
        """Also true for any admin, and for an approver who is away. Nobody decides their own, unless they're alone."""
        if user.id not in self.members:
            return False
        if user.id == approval.person_id:
            return self.is_only_admin(user)
        if self.members[user.id].role == ROLE.ADMIN.value:
            return True
        usual, today = self._choose(approval.person, approval.approver)
        return user in (usual, *today)

    def manages(self, user, person_id) -> bool:
        own = next((row for key, row in self.members.items() if str(key) == str(person_id)), None)
        if own is None or own.manager_id not in self.members or own.manager_id == own.member_id:
            return False
        return user.id == own.manager_id or user == self._in_charge(own.manager_id, own.member_id)

    def could_decide(self, user) -> bool:
        """Whether requests can reach them at all: an admin, someone's manager, or who stands in for one."""
        member = self.members.get(user.id)
        if member is None:
            return False
        if member.role == ROLE.ADMIN.value:
            return True
        return any(user in self._choose(row.member)[1] for row in self.members.values() if row.member_id != user.id)


def approvers_for(person, workspace, first=None) -> list[User]:
    return Approvers(workspace).of(person, first)


def manages(user, person_id, slug) -> bool:
    """Whether they're this person's manager, or stand in for the manager today."""
    return Approvers(slug).manages(user, person_id)


def asks(kind: ApprovalKind, workspace) -> bool:
    """Whether new records of this kind need a yes here."""
    if not kind.can_switch:
        return True
    return ApprovalSetting.objects.filter(workspace=workspace, kind=kind.key, is_on=True).exists()


def is_late(approval) -> bool:
    return approval.created_at < timezone.now() - LATE_AFTER


def waiting(workspace_slug: str, keep=lambda approval: True) -> list[tuple[ApprovalKind, Approval, object]]:
    """What waits for a yes, oldest first, with its record. Without modules that are off and deleted records.

    ``keep`` leaves approvals out before their records are loaded.
    """
    on = modules_on(workspace_slug)
    shown = {key: rules for key, rules in kinds().items() if rules.module in on}
    if not shown:
        return []
    rows = (
        Approval.objects.filter(workspace__slug=workspace_slug, state=ApprovalState.WAITING, kind__in=shown)
        .select_related("person__avatar_asset", "approver")
        .order_by("created_at", "id")
    )
    rows = [row for row in rows if keep(row)]
    records = {
        key: rules.get_records(ids)
        for key, rules in shown.items()
        if (ids := [row.record_id for row in rows if row.kind == key])
    }
    return [(shown[row.kind], row, record) for row in rows if (record := records[row.kind].get(row.record_id))]


def ask(kind: str, record, *, person, workspace) -> Approval | None:
    """Ask for a yes, in the transaction that saves the record.

    None means approvals are off here: treat the record as approved. A record that waits already keeps waiting, also
    when approvals were turned off since. The answer can also be approved already, when nobody else could decide;
    ``on_decided`` ran then.
    """
    rules = kinds()[kind]
    if not connection.in_atomic_block:
        raise RuntimeError("Ask in the transaction that saves the record.")
    same = {"workspace": workspace, "kind": kind, "record_id": record.pk, "state": ApprovalState.WAITING}
    if waits := Approval.objects.filter(**same).first():
        return waits
    if not asks(rules, workspace):
        return None
    first = rules.approver(record)
    approvers = approvers_for(person, workspace, first)
    approval, is_new = Approval.objects.get_or_create(**same, defaults={"person": person, "approver": first})
    if not is_new:
        return approval
    if rules.alone_is_yes and approvers == [person]:
        _save_decision(approval, ApprovalState.APPROVED, person, "")
        rules.on_decided(record, ApprovalState.APPROVED.value, person, "")
        return approval
    if not rules.tells_approvers:
        return approval
    name = person_name(person)
    _tell(
        approvers,
        rules,
        record,
        approval,
        "asked",
        actor=person,
        url=f"/{workspace.slug}/approvals/",
        subject=f"{name} is waiting for your answer",
        body=f"There's something to approve in {workspace.name}. Say yes, or send it back with a note.",
        button="Open approvals",
    )
    return approval


def _tell(receivers, rules, record, approval, text, *, actor, subject, body, button, url=None):
    # The card as the first receiver sees it. Its title holds nothing private
    card = rules.heading(record, receivers[0]) if receivers else {}
    if not card:
        return
    notify(
        receivers,
        workspace=approval.workspace,
        module=rules.module,
        record=record,
        text_key=f"approvals.notify.{text}",
        params={
            "name": person_name(actor),
            "note": approval.note,
            "title_key": card["title_key"],
            "title_params": card["params"],
        },
        url=url or card["url"],
        actor=actor,
        email={"subject": subject, "heading": subject, "body": body, "button": button},
    )


def _save_decision(approval, state, by, note):
    approval.state = state
    approval.note = note
    approval.decided_by = by
    approval.decided_at = timezone.now()
    approval.save(update_fields=["state", "note", "decided_by", "decided_at", "updated_at"])


def _refuse_if_decided(approval):
    if approval.state == ApprovalState.WAITING:
        return
    did = {
        ApprovalState.APPROVED: "already approved it",
        ApprovalState.SENT_BACK: "already sent it back",
        ApprovalState.WITHDRAWN: "took it back",
    }[approval.state]
    raise AlreadyDecided(f"{person_name(approval.decided_by) if approval.decided_by else 'Someone'} {did}.")


def _locked(rules, rows):
    """The latest of these approvals, locked, with its record.

    ``decided_by`` isn't joined: whoever waited for the lock would get the row as it is now, with the empty join
    from before.
    """
    approval = (
        rows.select_for_update(of=("self",))
        .select_related("workspace", "person", "approver")
        .order_by("-created_at")
        .first()
    )
    record = rules.get_records([approval.record_id]).get(approval.record_id) if approval else None
    if record is None:
        raise Approval.DoesNotExist
    return approval, record


def decide(kind: str, record_id, *, by, state, note="") -> Approval:
    """Say yes to a record or send it back. Raises ``NotAllowed``, ``NoteNeeded`` or ``AlreadyDecided``."""
    return decide_row(kind, Approval.objects.filter(kind=kind, record_id=record_id), by=by, state=state, note=note)


@transaction.atomic
def decide_row(kind: str, rows, *, by, state, note="", team: Approvers | None = None, version=None) -> Approval:
    """``decide`` for the latest of these approvals. The inbox uses it to answer exactly what it showed.

    ``team`` saves loading the team again when many are decided in one request. ``version`` is what
    ``ApprovalKind.version`` said when they looked at it.
    """
    rules, note = kinds()[kind], note.strip()
    if state not in (ApprovalState.APPROVED, ApprovalState.SENT_BACK):
        raise ValueError(state)
    approval, record = _locked(rules, rows)
    if not (team or Approvers(approval.workspace)).can_decide(by, approval):
        raise NotAllowed("Someone else decides this one.")
    if state == ApprovalState.SENT_BACK and not note:
        raise NoteNeeded("Add a note, so they know what to change.")
    _refuse_if_decided(approval)
    if version is not None and version != rules.version(record):
        name = approval.person.first_name or person_name(approval.person)
        raise ChangedMeanwhile(f"{name} changed {rules.what} while you were looking. Take another look.")
    _save_decision(approval, state, by, note)
    rules.on_decided(record, str(state), by, note)

    name, approved = person_name(by), state == ApprovalState.APPROVED
    _tell(
        [approval.person],
        rules,
        record,
        approval,
        str(state),
        actor=by,
        subject=f"{name} said yes" if approved else f"{name} sent something back",
        body=f"What you sent in {approval.workspace.name} is approved." if approved else note,
        button="Take a look",
    )
    return approval


@transaction.atomic
def withdraw(kind: str, record_id, *, by) -> None:
    """Take a request back while it waits. Only the person who asked can."""
    rules = kinds()[kind]
    approval, record = _locked(rules, Approval.objects.filter(kind=kind, record_id=record_id))
    if approval.person_id != by.id:
        raise NotAllowed("Only the person who asked can take it back.")
    _refuse_if_decided(approval)
    _save_decision(approval, ApprovalState.WITHDRAWN, by, "")
    rules.on_decided(record, ApprovalState.WITHDRAWN.value, by, "")


@transaction.atomic
def close_waiting(kind: str, record_id, *, by) -> None:
    """Withdraw what waits because the record itself changes, so nobody says yes to what they haven't seen.

    Ask again afterwards, in the same transaction. The record isn't told. Raises ``AlreadyDecided`` if someone was
    first.
    """
    rows = Approval.objects.select_for_update(of=("self",)).filter(kind=kind, record_id=record_id)
    approval = rows.order_by("-created_at").first()
    if approval is None:
        raise Approval.DoesNotExist
    _refuse_if_decided(approval)
    _save_decision(approval, ApprovalState.WITHDRAWN, by, "")
