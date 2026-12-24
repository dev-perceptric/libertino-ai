# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything that happened on a deal or at a client in one list: notes, moves and changes, newest first.

What someone gets depends on what they can open. A deal of someone else isn't in the list, nor in its total.
"""

# Python imports
from collections import defaultdict

# Django imports
from django.db.models import CharField, F, Max, Q, Value

# Module imports
from plane.db.models import (
    Budget,
    BudgetState,
    ClientCompany,
    ClientContact,
    Deal,
    DealMove,
    Invoice,
    Proposal,
    RecordActivity,
    TeamNote,
)
from plane.utils.activity import record_model
from plane.utils.api import person_data
from plane.utils.deals import title_of
from plane.utils.team_notes import NoteRows

NOTE, MOVE, EVENT, MONEY_EVENT = "note", "move", "event", "money_event"
COLUMNS = ("at", "row_id", "about", "about_id", "kind")
# The move to another stage says these already
SAID_BY_A_MOVE = ("moved", "won", "lost", "reopened")
# So does the budget that's agreed with a win, or offered again
WITH_ITS_DEAL = Q(record_type=Budget.RECORD_TYPE, field="state") & (
    Q(old_value=BudgetState.PROPOSED.value) | Q(new_value=BudgetState.PROPOSED.value)
)


def timeline(reader, *, deals, client=None, only_notes=False, limit=50, offset=0) -> tuple[list[dict], int]:
    """``reader`` is a ``Money``, and ``deals`` are ones they can open. With a ``client``, also what's about them."""
    parts = [_part(_notes(deals, client), F("created_at"), F("id"), NOTE)]
    if not only_notes:
        # The first one of a deal says no more than that the deal was made
        moves = DealMove.objects.filter(deal__in=deals).exclude(from_name="", from_stage__isnull=True)
        parts.append(_part(moves, F("moved_at"), F("id"), MOVE))
        parts += [_events(reader, deals, *source) for source in _sources(reader, deals, client)]
    everything = parts[0].union(*parts[1:], all=True) if parts[1:] else parts[0]
    page = list(everything.order_by("-at", "-row_id")[offset : offset + limit])
    ids = defaultdict(list)
    for row in page:
        ids[row["kind"]].append(row["row_id"])
    events = [row for row in page if row["kind"] in (EVENT, MONEY_EVENT)]
    rows = {
        **NoteRows(reader).by_id(TeamNote.objects.filter(pk__in=ids[NOTE])),
        **_move_rows(ids[MOVE]),
        **_event_rows(reader, events, ids[EVENT], ids[MONEY_EVENT]),
    }
    return [rows[row["row_id"]] for row in page if row["row_id"] in rows], everything.count()


def _notes(deals, client):
    found = Q(deal__in=deals)
    if client:
        found |= Q(client=client, deal__isnull=True)
    return TeamNote.objects.filter(found)


def _sources(reader, deals, client):
    """Whose history belongs in the list: the kind of record, which ones, and whether amounts show.

    A feature that keeps something for a client or a deal adds a line here.
    """
    offers = Budget.objects.filter(deal__in=deals, state=BudgetState.PROPOSED)
    agreed = reader.budgets().filter(Q(client=client) if client else Q(deal__in=deals))
    yield Deal, deals, True
    yield Budget, offers, True
    # The drafts that were deleted too: what happened to them is still there
    yield Proposal, Proposal.all_objects.filter(deal__in=deals), True
    if reader.sees_all:
        yield Budget, agreed, True
    else:
        yield Budget, agreed.filter(owner=reader.user), True
        yield Budget, agreed.exclude(owner=reader.user), False
    if client:
        yield ClientCompany, ClientCompany.objects.filter(pk=client.pk), reader.is_admin
        # The ones who left too: what they did is still there
        yield ClientContact, ClientContact.all_objects.filter(company=client), reader.is_admin
    invoices = Invoice.readable_by(reader.user, reader.slug).filter(sent_at__isnull=False)
    yield Invoice, invoices.filter(Q(client=client) if client else Q(lines__budget__deal__in=deals)), True


def _part(rows, at, row_id, kind):
    # Without the order of the model, which a union can't have
    texts = {"about": Value("", output_field=CharField()), "kind": Value(kind, output_field=CharField())}
    return rows.order_by().annotate(at=at, row_id=row_id, about_id=F("id"), **texts).values(*COLUMNS)


def _events(reader, deals, model, records, with_money):
    rows = RecordActivity.objects.filter(
        workspace__slug=reader.slug, record_type=model.RECORD_TYPE, record_id__in=records.order_by().values("pk")
    )
    if not with_money:
        rows = rows.filter(is_money=False)
    if model is Deal:
        rows = rows.exclude(verb__in=SAID_BY_A_MOVE)
    if model is Budget:
        # It's made along with its deal, which says so already
        rows = rows.exclude(WITH_ITS_DEAL)
        rows = rows.exclude(verb="created", record_id__in=deals.order_by().values("budget_id"))
    if model is Invoice:
        # How a draft came about is in the history of the invoice
        rows = rows.filter(verb="sent")
    # The fields of one change are one row in the list
    events = rows.order_by().values("event_id", "record_id", "record_type").annotate(at=Max("created_at"))
    kind = Value(MONEY_EVENT if with_money else EVENT, output_field=CharField())
    about = {"about": F("record_type"), "about_id": F("record_id")}
    return events.annotate(row_id=F("event_id"), kind=kind, **about).values(*COLUMNS)


def _move_rows(ids):
    moves = DealMove.objects.filter(pk__in=ids).select_related(
        "deal", "moved_by__avatar_asset", "from_stage", "to_stage"
    )
    return {
        move.id: {
            "id": str(move.id),
            "kind": "move",
            "at": move.moved_at,
            "by": person_data(move.moved_by),
            "from": _stage(move.from_stage, move.from_name),
            "to": _stage(move.to_stage, move.to_name),
            "deal": {"id": str(move.deal_id), "name": move.deal.name},
        }
        for move in moves
    }


def _stage(stage, name):
    """What it was called back then. A stage of ours has a key, and the app knows its name in every language."""
    key = stage.key if stage and not stage.name and title_of(stage) == name else ""
    return {"key": key, "name": "" if key else name}


def _event_rows(reader, events, ids, money_ids):
    found = Q(event_id__in=ids, is_money=False) | Q(event_id__in=money_ids)
    # The index of the history goes by record, and nothing finds an event on its own
    history = RecordActivity.objects.filter(
        workspace__slug=reader.slug,
        record_type__in={event["about"] for event in events},
        record_id__in={event["about_id"] for event in events},
    )
    changes = history.filter(found).exclude(WITH_ITS_DEAL).select_related("actor__avatar_asset")
    rows, records = {}, defaultdict(set)
    for change in changes.order_by("-created_at"):
        records[change.record_type].add(change.record_id)
        row = rows.setdefault(
            change.event_id,
            {
                "id": str(change.event_id),
                "kind": "event",
                "at": change.created_at,
                "by": person_data(change.actor),
                "record_type": change.record_type,
                "record_id": str(change.record_id),
                "verb": change.verb,
                "changes": [],
            },
        )
        if change.field:
            row["changes"].append({"field": change.field, "old": change.old_value, "new": change.new_value})
    titles = {
        str(record.pk): str(record) if isinstance(record, Invoice) else record.name or getattr(record, "email", "")
        for record_type, record_ids in records.items()
        for record in record_model(record_type).all_objects.filter(pk__in=record_ids)
    }
    for row in rows.values():
        row["title"] = titles.get(row["record_id"], "")
    return rows
