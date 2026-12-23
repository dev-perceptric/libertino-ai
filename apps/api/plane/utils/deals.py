# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything that happens to a deal. The views and the client's answer to a proposal both go through here.

Whoever changes a deal holds it first with ``locked_deal``, and then its budget, lines and time, in that order.
The client and the project come last.
"""

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.db.models import Deal, DealMove, DealStage, LostReason, StageKind, Workspace
from plane.utils.money import Money


class DealError(Exception):
    """Why something can't be done, in words for the person who tried. The views answer with ``payload``."""

    def __init__(self, message, *, field=None, code=None, status=400, **extra):
        super().__init__(message)
        self.status = status
        named = {"field": field, "code": code}
        self.payload = {"error": message, **{name: value for name, value in named.items() if value}, **extra}


def deals_for(user, slug):
    """The deals this person can open."""
    return Money(user, slug).deals()


def can_change(user, deal):
    return Money(user, deal.workspace.slug).changes_deal(deal)


def locked_deal(slug, deal_id, user=None):
    """The deal, held until the end of the transaction. With a ``user``, only one they can open."""
    deals = Deal.objects.filter(workspace__slug=slug) if user is None else deals_for(user, slug)
    # Without its relations: a row that changed while we waited would no longer match them
    deals.select_for_update(of=("self",)).get(pk=deal_id)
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
    "talking": "In conversation",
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
