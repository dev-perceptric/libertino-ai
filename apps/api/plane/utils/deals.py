# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything that happens to a deal. The views and the client's answer to a proposal both go through here.

Whoever changes a deal holds it first with ``locked_deal``, and then its budget, lines and time, in that order.
The client and the project come last.
"""

# Django imports
from django.db import connection, transaction
from django.utils import timezone

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.db.models import (
    START_WORK,
    Budget,
    BudgetKind,
    BudgetState,
    ClientCompany,
    ClientContact,
    ClientStage,
    Deal,
    DealMember,
    DealMove,
    DealStage,
    ExtraHours,
    LostReason,
    PeriodLength,
    StageKind,
    TeamNote,
    UnusedHours,
    User,
    Workspace,
)
from plane.utils import proposals
from plane.utils.activity import Change, changes_between, record_activity
from plane.utils.api import person_ref
from plane.utils.budget import decimals
from plane.utils.budget_history import budget_facts, record_budget
from plane.utils.budget_periods import remove_periods, today_in
from plane.utils.client_portal import person_name
from plane.utils.clients import clients_for, make_lead
from plane.utils.deal_rules import (
    CLOSED,
    DealError,
    check_client,
    check_not_starting,
    check_open,
    has_time,
    people_with_money,
)
from plane.utils.deal_steps import add_step
from plane.utils.deal_value import is_priced
from plane.utils.money import Money
from plane.utils.notify import notify
from plane.utils.numbers import next_number


def deals_for(user, slug):
    """The deals this person can open."""
    return Money(user, slug).deals()


def can_change(user, deal):
    return Money(user, deal.workspace.slug).changes_deal(deal)


def locked_deal(slug, deal_id, user=None):
    """The deal, held until the end of the transaction. With a ``user``, only one they can open.

    While a template is built for it, a ``user`` hears that right away. Without one, this waits its turn.
    """
    deals = Deal.objects.filter(workspace__slug=slug) if user is None else deals_for(user, slug)
    if user and deals.filter(pk=deal_id).exists():
        check_not_starting(deal_id)
    # Without its relations: a row that changed while we waited would no longer match them
    deals.select_for_update(of=("self",)).get(pk=deal_id)
    if user:
        # It can have been queued while we waited
        check_not_starting(deal_id)
    return Deal.objects.select_related(
        "workspace", "stage", "owner", "main_contact", "budget__project", "client__workspace"
    ).get(pk=deal_id)


# Stages and reasons
STAGES = (
    ("new", 10, StageKind.OPEN, "#60646C"),
    ("talking", 30, StageKind.OPEN, "#3E63DD"),
    ("sent", 60, StageKind.OPEN, "#F5A623"),
    ("won", 100, StageKind.WON, "#30A46C"),
    ("lost", 0, StageKind.LOST, "#E5484D"),
)
REASONS = ("price", "timing", "other_agency", "no_answer", "other")
# The web app has these in every language. Emails and the history use English
TITLES = {
    "new": "New",
    "talking": "Talking",
    "sent": "Proposal sent",
    "won": "Won",
    "lost": "Lost",
    "price": "Price",
    "timing": "Timing",
    "other_agency": "Went with someone else",
    "no_answer": "No answer",
    "other": "Other",
}
# Won and Lost come last, whatever happens to the others
ORDER_OF_KINDS = (StageKind.OPEN, StageKind.WON, StageKind.LOST)


def title_of(stage_or_reason):
    return stage_or_reason.name or TITLES[stage_or_reason.key]


def _hold(workspace):
    """One change of the stages or reasons at a time."""
    Workspace.objects.select_for_update(no_key=True).get(pk=workspace.pk)


def _rows_of(model, workspace, standard):
    """The rows of this workspace. The first visit makes the standard ones."""
    if found := list(model.objects.filter(workspace=workspace)):
        return found
    with transaction.atomic():
        _hold(workspace)
        # Someone else can have made them while this waited
        if not model.objects.filter(workspace=workspace).exists():
            model.objects.bulk_create(
                model(workspace=workspace, sort_order=position, **fields)
                for position, fields in enumerate(standard, start=1)
            )
    return list(model.objects.filter(workspace=workspace))


def stages_of(workspace) -> list[DealStage]:
    standard = [
        {"key": key, "chance": chance, "kind": kind, "color": color, "takes_sent": key == "sent"}
        for key, chance, kind, color in STAGES
    ]
    stages = _rows_of(DealStage, workspace, standard)
    return sorted(stages, key=lambda stage: ORDER_OF_KINDS.index(stage.kind))


def reasons_of(workspace) -> list[LostReason]:
    return _rows_of(LostReason, workspace, [{"key": key} for key in REASONS])


def open_stages_of(workspace):
    return [stage for stage in stages_of(workspace) if stage.kind == StageKind.OPEN]


def _last_place(rows):
    return max((row.sort_order for row in rows), default=0) + 1


def _name_given(data, record, message):
    """A standard stage or reason can go back to its own name. The others always need one."""
    if not data.get("name", getattr(record, "name", "")) and not getattr(record, "key", ""):
        raise DealError(message, field="name")


def add_stage(workspace, data):
    _name_given(data, None, "Give the stage a name.")
    with transaction.atomic():
        stages = stages_of(workspace)
        _hold(workspace)
        fields = {"color": STAGES[0][3], **data}
        DealStage.objects.create(workspace=workspace, sort_order=_last_place(stages), **fields)


def change_stage(stage, data):
    _name_given(data, stage, "Give the stage a name.")
    if stage.kind != StageKind.OPEN and data.get("chance", stage.chance) != stage.chance:
        raise DealError("Won is always 100% and Lost is always 0%.", field="chance")
    for field, value in data.items():
        setattr(stage, field, value)
    stage.save(update_fields=[*data, "updated_at"])


@transaction.atomic
def order_stages(workspace, ids):
    _hold(workspace)
    stages = {stage.id: stage for stage in open_stages_of(workspace)}
    if len(ids) != len(stages) or set(ids) != set(stages):
        raise DealError("The stages changed in the meantime. Reload the page and try again.", field="ids")
    for position, stage_id in enumerate(ids, start=1):
        stages[stage_id].sort_order = position
    DealStage.objects.bulk_update(stages.values(), ["sort_order"])


@transaction.atomic
def remove_stage(stage, *, move_to, by):
    """Its deals go to ``move_to``, the id of another open stage. Without deals nobody has to pick one."""
    _hold(stage.workspace)
    # Waits for deals that are on their way to this stage. Later ones find it gone
    stage = DealStage.objects.select_for_update().select_related("workspace").get(pk=stage.pk)
    if stage.kind != StageKind.OPEN:
        raise DealError("Won and Lost always stay.")
    others = [other for other in open_stages_of(stage.workspace) if other.id != stage.id]
    if not others:
        raise DealError("Keep at least one open stage.")
    target = next((other for other in others if str(other.id) == move_to), None)
    if move_to and not target:
        raise DealError("Pick another open stage.", field="move_to")
    deals = Deal.objects.filter(stage=stage)
    count = deals.count()
    if count and not target:
        message = (
            "There's 1 deal in this stage. Pick where it goes."
            if count == 1
            else f"There are {count} deals in this stage. Pick where they go."
        )
        raise DealError(message, code="has_deals", status=409, count=count)
    target = target or others[-1]
    now = timezone.now()
    DealMove.objects.bulk_create(_move_row(deal, stage, target, by, now) for deal in deals.only("id"))
    # Also the deleted ones. They'd keep the nightly cleanup from removing the stage
    Deal.all_objects.filter(stage=stage).update(stage=target, chance=None, updated_at=now)
    if stage.takes_sent:
        DealStage.objects.filter(pk=stage.pk).update(takes_sent=False)
        DealStage.objects.filter(pk=target.pk).update(takes_sent=True)
    stage.delete()


def _move_row(deal, from_stage, to_stage, by, at):
    return DealMove(
        deal=deal,
        from_stage=from_stage,
        to_stage=to_stage,
        from_name=title_of(from_stage) if from_stage else "",
        to_name=title_of(to_stage),
        to_kind=to_stage.kind,
        moved_by=by,
        moved_at=at,
    )


def add_reason(workspace, data):
    _name_given(data, None, "Give the reason a name.")
    with transaction.atomic():
        reasons = reasons_of(workspace)
        _hold(workspace)
        LostReason.objects.create(workspace=workspace, sort_order=_last_place(reasons), name=data["name"])


def change_reason(reason, data):
    _name_given(data, reason, "Give the reason a name.")
    reason.name = data.get("name", reason.name)
    if "is_archived" in data:
        reason.archived_at = (reason.archived_at or timezone.now()) if data["is_archived"] else None
    reason.save(update_fields=["name", "archived_at", "updated_at"])


def remove_reason(reason):
    if reason.deals.exists():
        change_reason(reason, {"is_archived": True})
    else:
        reason.delete()


# Deals
# What was agreed doesn't change on a won deal
AGREED = ("client_id", "currency", "rough_value", "chance")
PLAIN = ("name", "chance", "rough_value", "expected_close", "source")


def deal_facts(deal) -> dict:
    """What can change on a deal, with the values people read. A contact is only kept by id, so nothing about
    a person stays behind in the history."""
    owner = deal.owner
    return {
        "name": deal.name,
        "client": {"id": str(deal.client_id), "name": deal.client.name},
        "owner": {"id": str(owner.id), "name": person_name(owner)} if owner else None,
        "kind": deal.budget.kind,
        "months": deal.months,
        "chance": deal.chance,
        "rough_value": None if deal.rough_value is None else f"{deal.rough_value:.2f}",
        "expected_close": deal.expected_close,
        "source": deal.source,
        "main_contact": str(deal.main_contact_id) if deal.main_contact_id else None,
    }


def _record_changes(deal, before, *, by):
    changes = changes_between(before, deal_facts(deal), money={"rough_value"})
    record_activity(deal, "updated", actor=by, changes=changes)


@transaction.atomic
def create_deal(*, by, workspace, money, data) -> Deal:
    """A deal with its own proposed budget. A ``client_name`` makes a new client that's still a lead."""
    if not money.sees_some:
        raise PermissionDenied("Ask an admin if you need to make deals.")
    owner = _owner_for(workspace, money, data["owner_id"]) if "owner_id" in data else by
    if "stage_id" in data:
        stage = _open_stage(workspace, data["stage_id"])
    else:
        stage = open_stages_of(workspace)[0]
    if data.get("client_id"):
        client = _client_for(by, workspace, data["client_id"])
    elif data.get("client_name"):
        client = make_lead(workspace, data["client_name"], by=by)
    else:
        raise DealError(PICK_A_CLIENT, field="client_id")
    today = today_in(workspace)
    budget = Budget(
        workspace=workspace,
        client=client,
        owner=owner,
        name=data["name"],
        number=next_number(workspace, "budget", today),
        currency=client.pays_in,
        state=BudgetState.PROPOSED,
    )
    budget.save()
    deal = Deal(workspace=workspace, client=client, budget=budget, owner=owner, stage=stage, opened_on=today)
    for field in PLAIN:
        setattr(deal, field, data.get(field, getattr(deal, field)))
    _check_cents(deal)
    _keep_stage(stage)
    deal.save()
    _move_row(deal, None, stage, by, timezone.now()).save()
    record_budget(budget, None, actor=by)
    record_activity(deal, "created", actor=by)
    return deal


def change_deal(deal, *, by, money, data) -> None:
    """The caller holds the deal. Its budget follows until the deal is won, and is on its own after that."""
    is_won = deal.stage.kind == StageKind.WON
    if is_won and (field := next((field for field in AGREED if field in data), None)):
        raise DealError(CLOSED[StageKind.WON], field=field)
    before = deal_facts(deal)
    budget = hold_budget(deal)
    budget_before, currency_before = budget_facts(budget), budget.currency
    lines = list(budget.services.all())
    if "owner_id" in data and data["owner_id"] != deal.owner_id:
        deal.owner = _owner_for(deal.workspace, money, data["owner_id"])
    if "client_id" in data and data["client_id"] != deal.client_id:
        _set_client(deal, by, data["client_id"], has_lines=bool(lines))
    if data.get("currency", budget.currency) != budget.currency:
        if lines:
            raise DealError("The currency can't change once there are lines.", field="currency")
        budget.currency = data["currency"]
    if "rough_value" in data and data["rough_value"] != deal.rough_value:
        for line in lines:
            line.budget = budget
        if any(is_priced(line) for line in lines):
            raise DealError("The services decide the value now.", field="rough_value")
    if "main_contact_id" in data:
        deal.main_contact = _contact_at(deal.client, data["main_contact_id"])
    for field in PLAIN:
        setattr(deal, field, data.get(field, getattr(deal, field)))
    if "rough_value" in data or budget.currency != currency_before:
        _check_cents(deal)
    deal.save()
    if not is_won:
        budget.name, budget.owner = deal.name, deal.owner
        budget.save()
        record_budget(budget, budget_before, actor=by)
    _record_changes(deal, before, by=by)


def set_kind(deal, *, by, kind, amount=None, months=None) -> None:
    """Sell it once, or by the month. ``months`` empty is a retainer with an open end.

    A budget that was agreed stays what it is. This one has no months yet, so it can still change.
    """
    check_open(deal)
    before, budget = deal_facts(deal), hold_budget(deal)
    lines = list(budget.services.filter(closed_at__isnull=True))
    for line in lines:
        line.budget = budget
    if amount is not None:
        if any(is_priced(line) for line in lines):
            raise DealError("The services decide the value now.", field="amount")
        deal.rough_value = amount
        _check_cents(deal, field="amount")
    is_retainer = kind == BudgetKind.RETAINER
    if is_retainer:
        without = next((line for line in lines if line.quantity is None), None)
        if without:
            raise DealError(f"{without.name} has no number of hours yet. A retainer needs one.", field="kind")
        # The same as ``fill_line`` does with a line that's typed in later
        budget.services.update(has_ceiling=False)
    else:
        budget.services.update(unused=UnusedHours.END, unused_lasts=None, extra=ExtraHours.GIVEN_AWAY)
    budget.kind, budget.every = kind, PeriodLength.MONTH if is_retainer else ""
    budget.save(update_fields=["kind", "every", "updated_at", "updated_by"])
    deal.months = months if is_retainer else None
    deal.save(update_fields=["months", "rough_value", "updated_at", "updated_by"])
    _record_changes(deal, before, by=by)


def hold_budget(deal):
    """The budget of a deal that's held already, until the end of the transaction."""
    budgets = Budget.objects.select_related("workspace", "client__workspace", "project", "owner")
    deal.budget = budgets.select_for_update(of=("self",)).get(pk=deal.budget_id)
    return deal.budget


def _owner_for(workspace, money, user_id):
    if user_id == money.user.id:
        return money.user
    if not money.is_admin:
        raise PermissionDenied("Ask an admin to give this deal to someone else.")
    return people_with_money(workspace, [user_id], field="owner_id")[0]


PICK_A_CLIENT = "Pick a client, or type a new name."


def _client_for(user, workspace, client_id):
    client = clients_for(user, workspace.slug).select_related("workspace").filter(pk=client_id).first()
    if client is None:
        raise DealError(PICK_A_CLIENT, field="client_id")
    check_client(client, field="client_id")
    return client


def _set_client(deal, by, client_id, *, has_lines):
    if proposals.client_is_fixed(deal):
        raise DealError(
            f"A proposal went out to {deal.client.name}, so the client stays. Make a new deal instead.",
            field="client_id",
        )
    budget = deal.budget
    deal.client = budget.client = _client_for(by, deal.workspace, client_id)
    # These belong to the client it had
    deal.main_contact = budget.project = None
    TeamNote.objects.filter(deal=deal).update(client=deal.client)
    if not has_lines:
        budget.currency = deal.client.pays_in


def _contact_at(client, contact_id):
    if contact_id is None:
        return None
    contact = ClientContact.objects.select_related("user").filter(pk=contact_id, company=client).first()
    if contact is None:
        raise DealError(f"Pick someone who works at {client.name}.", field="main_contact_id")
    return contact


def _check_cents(deal, field="rough_value"):
    value, currency = deal.rough_value, deal.budget.currency
    if value is not None and not decimals(currency) and value != value.to_integral_value():
        raise DealError(f"{currency} has no cents. Use a whole number.", field=field)


def _open_stage(workspace, stage_id):
    stage = next((stage for stage in open_stages_of(workspace) if stage.id == stage_id), None)
    if stage is None:
        raise DealError("Pick one of the open stages.", field="stage_id")
    return stage


def _keep_stage(stage):
    """An admin can be removing this stage right now, see ``remove_stage``. This waits for that, and keeps the
    stage until the deal is saved. A foreign key alone isn't checked before the end of the transaction."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1 FROM deal_stages WHERE id = %s AND deleted_at IS NULL FOR KEY SHARE", [str(stage.pk)])
        if cursor.fetchone() is None:
            raise DealError("This stage was removed a moment ago. Pick another one.", field="stage_id")


def set_people(deal, user_ids, *, by) -> None:
    """Who can open this deal besides its owner and the admins. The caller holds the deal."""
    people = people_with_money(deal.workspace, list(dict.fromkeys(user_ids)), field="user_ids")
    before = _people_on(deal)
    # The owner opens it anyway, and stays the owner when someone takes them off the list
    wanted = {user.id for user in people} - {deal.owner_id}
    deal.members.exclude(user__in=wanted).delete()
    DealMember.objects.bulk_create(DealMember(deal=deal, user_id=user_id) for user_id in wanted - set(before))
    _record_people(deal, before, by=by)


def add_people(deal, people, *, by) -> None:
    """The caller checked that they see amounts, and may not hold the deal, so someone may be on it by now."""
    before = _people_on(deal)
    DealMember.objects.bulk_create((DealMember(deal=deal, user=user) for user in people), ignore_conflicts=True)
    _record_people(deal, before, by=by)


def _people_on(deal) -> dict:
    users = User.objects.filter(deal_members__deal=deal, deal_members__deleted_at__isnull=True)
    return {user.id: person_ref(user) for user in users.order_by("first_name", "last_name", "id")}


def _record_people(deal, before, *, by):
    before, after = {"people": list(before.values())}, {"people": list(_people_on(deal).values())}
    record_activity(deal, "updated", actor=by, changes=changes_between(before, after))


def set_stage(deal, stage, *, by, verb, changes=(), source="app", **fields):
    """Every way a deal gets to another stage ends here. The caller holds the deal."""
    old, now = deal.stage, timezone.now()
    _keep_stage(stage)
    deal.stage, deal.chance = stage, None
    for field, value in fields.items():
        setattr(deal, field, value)
    deal.save(update_fields=["stage", "chance", *fields, "updated_at"])
    _move_row(deal, old, stage, by, now).save()
    names = [{"id": str(row.id), "name": title_of(row)} for row in (old, stage)]
    record_activity(deal, verb, actor=by, changes=[Change("stage", *names), *changes], source=source)


def move_deal(deal, stage_id, *, by) -> None:
    check_open(deal)
    stage = _open_stage(deal.workspace, stage_id)
    if stage.id != deal.stage_id:
        set_stage(deal, stage, by=by, verb="moved")


def move_to_sent_stage(deal, *, by) -> None:
    """A proposal went out. The deal moves along, unless it's further already."""
    stages = open_stages_of(deal.workspace)
    places = [stage.id for stage in stages]
    target = next((stage for stage in stages if stage.takes_sent), None)
    if target and deal.stage_id in places and places.index(deal.stage_id) < places.index(target.id):
        set_stage(deal, target, by=by, verb="moved")


def delete_deal(deal, *, by) -> None:
    """Nobody agreed to it, so its budget goes along. The history of both stays."""
    if deal.stage.kind == StageKind.WON:
        raise DealError("This deal is won, so it stays.")
    if proposals.client_is_fixed(deal):
        raise DealError("This deal has a proposal that was sent, so it stays. Mark it as lost instead.")
    budget = hold_budget(deal)
    record_activity(deal, "deleted", actor=by)
    record_activity(budget, "deleted", actor=by)
    deal.delete()
    budget.delete()


# How a deal ends
def _stage_of_kind(workspace, kind):
    return next(stage for stage in stages_of(workspace) if stage.kind == kind)


def check_can_win(deal, *, closes_proposal=False) -> None:
    if deal.stage.kind == StageKind.WON:
        raise DealError("This deal is won already.", code="already_won", status=409)
    check_open(deal)
    proposal = proposals.open_proposal(deal)
    if proposal and not closes_proposal:
        error = "The proposal is still open. Winning the deal closes it."
        raise DealError(error, code="proposal_open", status=409, proposal=proposal)


def win_deal(deal, *, by, source="hand", closes_proposal=False) -> None:
    """The budget counts from now on, with the same services and prices. The caller holds the deal.

    With ``source="proposal"`` the client said yes, so nothing here may refuse. ``by`` is then None, or whoever
    on the team wrote it down.
    """
    is_by_hand = source == "hand"
    if is_by_hand:
        check_can_win(deal, closes_proposal=closes_proposal)
        proposals.close_proposals(deal, by=by)
    elif deal.stage.kind == StageKind.WON:
        return
    budget = hold_budget(deal)
    before = budget_facts(budget)
    budget.state = BudgetState.ACTIVE
    budget.save(update_fields=["state", "updated_at", "updated_by"])
    record_budget(budget, before, actor=by)
    set_stage(
        deal,
        _stage_of_kind(deal.workspace, StageKind.WON),
        by=by,
        verb="won",
        closed_at=timezone.now(),
        lost_reason=None,
        lost_note="",
    )
    _make_client(deal.client_id, by=by)
    add_step(deal, text="Start the work", by=by, due_on=today_in(deal.workspace), kind=START_WORK)
    if is_by_hand and deal.owner:
        _tell_owner(deal, by)


def _make_client(client_id, *, by):
    """A lead who said yes is a client. Someone from the past stays that, as long as nobody says otherwise."""
    client = ClientCompany.objects.select_for_update(no_key=True, of=("self",)).select_related("workspace")
    client = client.get(pk=client_id)
    if client.stage == ClientStage.LEAD:
        client.stage = ClientStage.CLIENT
        client.save(update_fields=["stage", "updated_at", "updated_by"])
        changes = [Change("stage", ClientStage.LEAD.value, ClientStage.CLIENT.value)]
        record_activity(client, "updated", actor=by, changes=changes)


def _tell_owner(deal, by):
    title = f"{deal.name} is won"
    notify(
        [deal.owner],
        workspace=deal.workspace,
        module="sales",
        record=deal,
        text_key="deals.notify.won",
        params={"deal": deal.name, "client": deal.client.name},
        url=f"/{deal.workspace.slug}/deals/{deal.id}",
        actor=by,
        email={
            "subject": title,
            "heading": title,
            "body": f"{person_name(by)} marked this deal with {deal.client.name} as won.",
            "button": "Open the deal",
        },
    )


def lose_deal(deal, *, by, reason_id, note="") -> None:
    """The caller holds the deal. Its budget stays an offer, and its next steps wait in case it's reopened."""
    if deal.stage.kind == StageKind.LOST:
        raise DealError("This deal is lost already.")
    check_open(deal)
    reasons = LostReason.objects.filter(workspace=deal.workspace, archived_at__isnull=True)
    reason = reasons.filter(pk=reason_id).first()
    if reason is None:
        raise DealError("Pick a reason.", field="reason_id")
    proposals.close_proposals(deal, by=by)
    set_stage(
        deal,
        _stage_of_kind(deal.workspace, StageKind.LOST),
        by=by,
        verb="lost",
        closed_at=timezone.now(),
        lost_reason=reason,
        lost_note=note,
    )


def reopen_deal(deal, *, by) -> None:
    """Back to the open stage it was in last. The caller holds the deal.

    The budget of a won deal is only offered again. Its project stays, so winning again can go on with it.
    """
    if deal.stage.kind == StageKind.OPEN:
        raise DealError("This deal is open already.")
    if deal.stage.kind == StageKind.WON:
        _take_back_budget(deal, by=by)
        deal.steps.filter(kind=START_WORK, done_at__isnull=True).delete()
    was_in = deal.moves.order_by("-moved_at").values_list("from_stage_id", flat=True).first()
    stages = open_stages_of(deal.workspace)
    set_stage(
        deal,
        next((stage for stage in stages if stage.id == was_in), stages[0]),
        by=by,
        verb="reopened",
        closed_at=None,
        started_at=None,
        lost_reason=None,
        lost_note="",
    )


def _take_back_budget(deal, *, by):
    # Whoever saves time holds the budget too, so nothing lands on it after this
    budget = hold_budget(deal)
    if has_time(budget):
        raise DealError("There's already time on this budget, so the deal stays won.")
    before = budget_facts(budget)
    remove_periods(budget.periods.all())
    if budget.client_id != deal.client_id:
        budget.project = None
    budget.state, budget.is_first_by_day = BudgetState.PROPOSED, False
    budget.starts_on = budget.ends_on = budget.paused_from = budget.paused_until = None
    # It follows the deal again
    budget.name, budget.owner, budget.client = deal.name, deal.owner, deal.client
    budget.save()
    record_budget(budget, before, actor=by)
