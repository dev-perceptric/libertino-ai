# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Budgets: make one, look at what's left, and put time on it that landed nowhere."""

# Python imports
from collections import defaultdict
from datetime import timedelta

# Django imports
from django.db import transaction
from django.db.models import OuterRef
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.base import (
    TEAM,
    ConflictError,
    attention_order,
    budget_data,
    refuse,
    refuse_proposed,
)
from plane.app.views.budget.detail import BudgetDetailView, unplaced_time
from plane.app.views.budget.finish import FinishingView
from plane.app.views.budget.line import MAX_LINES, LineSerializer, add_lines
from plane.app.views.budget.profit import profit_columns
from plane.app.views.time_tracking import entries_data
from plane.db.models import (
    Budget,
    BudgetKind,
    BudgetState,
    ClientCompany,
    ClientSees,
    ClientWorkItem,
    Deal,
    Expense,
    PeriodLength,
    PeriodState,
    Project,
    TimeEntry,
    WorkItemService,
    Workspace,
    WorkspaceMember,
)
from plane.utils.activity import record_activity
from plane.utils.budget import budget_sums, entry_worths, live_time
from plane.utils.budget_history import budget_facts, record_budget
from plane.utils.budget_limits import budget_changed, room_to_place
from plane.utils.budget_lines import in_a_month
from plane.utils.budget_periods import (
    arrange_periods,
    at_the_start,
    day_name,
    is_paused,
    period_name,
    period_of,
    rearrange_periods,
    today_in,
)
from plane.utils.budget_repricing import Repricing
from plane.utils.clients import clients_for
from plane.utils.deleted import note_links, put_away
from plane.utils.expenses import let_go
from plane.utils.finishing import finish_budget, reopen_budget
from plane.utils.invoice_locks import check_can_change_client, check_can_delete_budget, invoiced_months
from plane.utils.numbers import next_number
from plane.utils.reporting.words import duration
from plane.utils.time_locks import check_locks, locks_for
from plane.utils.time_tracking import ProjectClients, entries_with_client, team_project_ids

# A budget is only proposed as long as its deal is open, see ``plane.utils.deals``
STATES = [BudgetState.ACTIVE, BudgetState.FINISHED]
MAX_PAGE = 200
MAX_ENTRIES = 500
MAX_YEARS_BACK = 3
FIELDS = (
    *("name", "starts_on", "ends_on", "po_number", "note"),
    *("warn_first", "warn_second", "client_sees", "client_sees_names", "tells_client"),
    "client_sees_planned_hours",
    *("paused_from", "paused_until", "closes_after_days", "is_first_by_day"),
)
# What still changes on a finished budget: reopening, notes, and what the client reads
ALWAYS = {
    *("state", "note", "po_number", "is_confirmed"),
    *("client_sees", "client_sees_names", "client_sees_notes", "client_sees_planned_hours"),
}
# These say when the months of a retainer are
MONTH_FIELDS = ("starts_on", "ends_on", "paused_from", "paused_until", "is_first_by_day")


class BudgetSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    # Left out: the client of the project
    client_id = serializers.UUIDField(required=False)
    # Empty: work that isn't in a project
    project_id = serializers.UUIDField(required=False, allow_null=True)
    # Left out: what the client pays in
    currency = serializers.RegexField(r"^[A-Z]{3}$", required=False)
    starts_on = serializers.DateField(required=False, allow_null=True)
    ends_on = serializers.DateField(required=False, allow_null=True)
    owner_id = serializers.UUIDField(required=False, allow_null=True)
    po_number = serializers.CharField(max_length=60, allow_blank=True, required=False)
    note = serializers.CharField(max_length=2000, allow_blank=True, required=False)
    state = serializers.ChoiceField(choices=STATES, required=False)
    warn_first = serializers.IntegerField(min_value=1, max_value=100, required=False)
    warn_second = serializers.IntegerField(min_value=1, max_value=200, required=False)
    client_sees = serializers.ChoiceField(choices=ClientSees.choices, required=False)
    client_sees_names = serializers.BooleanField(required=False)
    # On work items that are shared with them
    client_sees_planned_hours = serializers.BooleanField(required=False)
    # Only notes that are written from now on
    client_sees_notes = serializers.BooleanField(required=False)
    tells_client = serializers.BooleanField(required=False)
    # Yes to another client, who pays something else for hours that were worked already
    is_confirmed = serializers.BooleanField(required=False)
    # It stays what it was made as
    kind = serializers.ChoiceField(choices=BudgetKind.choices, required=False)
    every = serializers.ChoiceField(choices=PeriodLength.choices, allow_blank=True, required=False)
    # Only for a retainer
    is_first_by_day = serializers.BooleanField(required=False)
    paused_from = serializers.DateField(required=False, allow_null=True)
    paused_until = serializers.DateField(required=False, allow_null=True)
    closes_after_days = serializers.IntegerField(min_value=0, max_value=60, required=False)


class NewBudgetSerializer(BudgetSerializer):
    # The budget takes the place of the hours a month that were on the client
    from_monthly_hours = serializers.BooleanField(required=False)
    lines = LineSerializer(many=True, max_length=MAX_LINES, required=False)


class BudgetFilterSerializer(serializers.Serializer):
    state = serializers.ChoiceField(choices=STATES, required=False)
    client = serializers.UUIDField(required=False, source="client_id")
    project = serializers.UUIDField(required=False, source="project_id")


class WithProfitSerializer(serializers.Serializer):
    with_profit = serializers.BooleanField(default=False)


class PageSerializer(serializers.Serializer):
    limit = serializers.IntegerField(min_value=1, max_value=MAX_PAGE, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)


class PlaceSerializer(serializers.Serializer):
    service_id = serializers.UUIDField()
    entry_ids = serializers.ListField(child=serializers.UUIDField(), min_length=1, max_length=MAX_ENTRIES)


class BudgetSaver:
    """Checks who a budget is for and who looks after it, and saves it."""

    def __init__(self, user, money):
        self.user = user
        self.money = money
        self.repricing = None

    def save(self, budget, data):
        is_new = budget._state.adding
        before = None if is_new else budget_facts(budget)
        old = {field: getattr(budget, field) for field in MONTH_FIELDS}
        old_client_id = budget.client_id
        changed = [field for field in FIELDS if field in data]
        if self.set_kind(budget, data):
            changed += ["kind", "every"]
        if is_new or {"client_id", "project_id", "currency"} & set(data):
            self.set_client(budget, data)
            changed += ["client", "project", "currency"]
            if not is_new and budget.client_id != old_client_id:
                changed += self.stop_sharing(budget)
        for field in FIELDS:
            setattr(budget, field, data.get(field, getattr(budget, field)))
        if budget.client_sees == ClientSees.NOTHING and budget.client_sees_planned_hours:
            budget.client_sees_planned_hours = False
            changed.append("client_sees_planned_hours")
        if budget.starts_on and budget.ends_on and budget.ends_on < budget.starts_on:
            refuse("The last day is before the first one.", field="ends_on")
        if budget.warn_second <= budget.warn_first:
            refuse("Pick a second percentage above the first.", field="warn_second")
        if "client_sees_notes" in data:
            shared_since = budget.notes_shared_since or timezone.now()
            budget.notes_shared_since = shared_since if data["client_sees_notes"] else None
            changed.append("notes_shared_since")
        moved = {field for field in MONTH_FIELDS if getattr(budget, field) != old[field]}
        if budget.kind == BudgetKind.RETAINER and moved:
            RetainerDates(budget, moved).check()
            changed += ["paused_from", "paused_until"]
        if self.set_owner(budget, data):
            changed.append("owner")
        budget.save(**({} if is_new else {"update_fields": [*changed, "updated_at", "updated_by"]}))
        if not is_new and moved:
            # A new budget gets its months after its lines
            rearrange_periods(budget, moved)
        record_budget(budget, before, actor=self.user)
        if self.repricing:
            self.repricing.record(actor=self.user)
        budget_changed(budget.id)

    @staticmethod
    def set_kind(budget, data):
        """Answers whether it was set. Only a new budget says what it is."""
        if not budget._state.adding:
            for field in ("kind", "every"):
                if data.get(field, getattr(budget, field)) != getattr(budget, field):
                    refuse("A budget stays what it was made as. Make a new one instead.", field=field)
        else:
            budget.kind = data.get("kind", BudgetKind.ONE_OFF)
            is_retainer = budget.kind == BudgetKind.RETAINER
            budget.every = (data.get("every") or PeriodLength.MONTH) if is_retainer else ""
        if budget.kind != BudgetKind.RETAINER:
            for field in ("paused_from", "paused_until", "is_first_by_day", "closes_after_days", "every"):
                if data.get(field):
                    refuse("Only a retainer has months. Leave this out for a one-off budget.", field=field)
        return budget._state.adding

    @staticmethod
    def stop_sharing(budget):
        """What the first client could see says nothing about the next one. Answers what was set."""
        budget.client_sees, budget.client_sees_names = ClientSees.NOTHING, False
        budget.notes_shared_since, budget.tells_client = None, False
        budget.client_sees_planned_hours = False
        budget.expenses.filter(show_client=True).update(show_client=False, updated_at=timezone.now())
        return [
            *("client_sees", "client_sees_names", "notes_shared_since", "tells_client"),
            "client_sees_planned_hours",
        ]

    def set_client(self, budget, data):
        project_id = data.get("project_id", budget.project_id)
        if project_id and project_id != budget.project_id:
            self.check_project(budget, project_id)
        client_id = data.get("client_id", budget.client_id)
        if project_id:
            client_id = self.client_of_project(budget, project_id, client_id, is_given="client_id" in data)
        clients = ClientCompany.objects.select_related("workspace").filter(workspace=budget.workspace)
        client = clients.filter(pk=client_id).first() if client_id else None
        if client is None:
            refuse("Pick a client.", field="client_id")
        if client.id != budget.client_id:
            self.check_client(client)
            if not budget._state.adding:
                self.check_time_of_others(budget, client)
        has_lines = not budget._state.adding and (budget.services.exists() or budget.expenses.exists())
        # A client's currency is copied. Prices that were agreed stay in the currency they're in
        usual = client.pays_in if client.id != budget.client_id and not has_lines else budget.currency
        currency = data.get("currency", usual)
        if has_lines and currency != budget.currency:
            refuse("The currency can't change once there are lines or expenses.", field="currency")
        if not budget._state.adding and (client.id, currency) != (budget.client_id, budget.currency):
            check_can_change_client(budget, "currency" if client.id == budget.client_id else "client_id")

        def change():
            budget.client, budget.project_id, budget.currency = client, project_id, currency

        self.repricing = Repricing([] if budget._state.adding else [budget], change)
        if self.repricing.rows and not data.get("is_confirmed"):
            raise ConflictError(**self.repricing.question)

    def check_project(self, budget, project_id):
        projects = Project.objects.filter(workspace=budget.workspace, archived_at__isnull=True)
        if not self.money.sees_all:
            projects = projects.filter(id__in=team_project_ids(self.user, budget.workspace.slug))
        if not projects.filter(pk=project_id).exists():
            refuse("Pick a project you work in.", field="project_id")

    def check_client(self, client):
        """A new line copies the client's rate, so only someone who works for a client gets to pick them."""
        if client.archived_at:
            refuse(f"{client.name} is archived. Restore the client first.", field="client_id")
        if not clients_for(self.user, client.workspace.slug).filter(pk=client.id).exists():
            refuse("Pick a client you work for.", field="client_id")

    @staticmethod
    def check_time_of_others(budget, client):
        """Work for one client never lands on a budget of another, so it can't go along to one either.

        In a project with two clients nobody may have said who some work is for. That time does move.
        """
        clients = ProjectClients(budget.workspace.slug)
        given = dict(
            ClientWorkItem.objects.filter(
                issue__time_entries__service__budget=budget, company__deleted_at__isnull=True
            ).values_list("issue_id", "company_id")
        )
        minutes = defaultdict(int)
        entries = live_time().filter(service__budget=budget).order_by("date", "created_at")
        for issue_id, project_id, worked in entries.values_list("issue_id", "project_id", "minutes"):
            owner_id = clients.client_id(given.get(issue_id), project_id)
            if owner_id in clients.companies and owner_id != client.id:
                minutes[clients.companies[owner_id].name] += worked
        if minutes:
            refuse(
                f"This budget has {duration(sum(minutes.values()))} of work for {' and '.join(minutes)}. "
                f"Make a new budget for {client.name}, or take that time off first.",
                field="client_id",
            )

    def client_of_project(self, budget, project_id, client_id, is_given):
        """The client of the project. With more than one, somebody has to say which."""
        projects_of = ProjectClients(budget.workspace.slug).projects_of
        choices = [company_id for company_id, project_ids in projects_of.items() if project_id in project_ids]
        if not choices:
            refuse("This project has no client yet. Add one on the Clients page first.", field="project_id")
        if client_id in choices:
            return client_id
        if is_given:
            refuse("This client isn't in the project.", field="client_id")
        if len(choices) > 1:
            refuse("This project has more than one client. Pick the one this budget is for.", field="client_id")
        return choices[0]

    def set_owner(self, budget, data):
        """Someone who only sees their own budgets keeps them. Others can hand one to anybody on the team.

        Answers whether the owner was set.
        """
        if not self.money.sees_all and data.get("owner_id", self.user.id) != self.user.id:
            raise PermissionDenied("Ask an admin to give this budget to someone else.")
        if self.money.sees_all and "owner_id" in data:
            owner_id = data["owner_id"]
            team = WorkspaceMember.objects.filter(
                workspace=budget.workspace, role__in=[role.value for role in TEAM], is_active=True
            )
            if owner_id and not team.filter(member_id=owner_id).exists():
                refuse("Pick someone from the team.", field="owner_id")
            budget.owner_id = owner_id
            return True
        if budget._state.adding:
            budget.owner = self.user
            return True
        return False


class RetainerDates:
    """Checks new dates of a retainer: they fit its months, and no time gets lost."""

    def __init__(self, budget, moved):
        self.budget = budget
        self.moved = moved
        self.every = budget.every
        self.today = today_in(budget.workspace)
        self.invoiced = {} if budget._state.adding else invoiced_months(budget)

    def check(self):
        budget = self.budget
        if {"starts_on", "is_first_by_day"} & self.moved:
            self.check_start()
        if {"starts_on", "ends_on"} & self.moved and budget.ends_on:
            first, last = period_of(budget.ends_on, self.every)
            if budget.ends_on != last:
                days = [day for day in (first - timedelta(days=1), last) if day >= budget.starts_on]
                self.refuse_day(f"A retainer stops at the end of a {self.every}.", days, "ends_on")
        if {"paused_from", "paused_until"} & self.moved:
            self.check_pause()
        self.check_time()

    def refuse_day(self, why, days, field):
        refuse(f"{why} Pick {' or '.join(day_name(day) for day in days)}.", field=field)

    def check_start(self):
        budget = self.budget
        field = "starts_on" if "starts_on" in self.moved else "is_first_by_day"
        for month in budget.periods.order_by("starts_on") if not budget._state.adding else ():
            self.check_invoiced(month, field)
        if not budget._state.adding and live_time().filter(service__budget=budget).exists():
            refuse("This retainer has already started, so its first day stays as it is.", field=field)
        if not budget._state.adding and budget.expenses.exists():
            refuse("This retainer has expenses on it already. Move them first, then change its start.", field=field)
        # Another year may have no February 29
        day = 28 if (self.today.month, self.today.day) == (2, 29) else self.today.day
        if budget.starts_on and budget.starts_on < self.today.replace(year=self.today.year - MAX_YEARS_BACK, day=day):
            refuse("Pick a first day within the last three years.", field="starts_on")

    def check_invoiced(self, period, field):
        """A month that's on an invoice can't go away."""
        is_sent = self.invoiced.get(period.starts_on)
        if is_sent is None:
            return
        name = at_the_start(period_name(period.starts_on, self.every))
        if is_sent:
            refuse(f"{name} is invoiced, so it stays. Credit the invoice first.", field=field)
        refuse(f"{name} is on a draft invoice, so it stays. Delete the draft first.", field=field)

    def check_pause(self):
        budget = self.budget
        if budget.paused_from is None:
            if budget.paused_until and "paused_from" not in self.moved:
                refuse("Say when the pause starts.", field="paused_from")
            budget.paused_until = None
            return
        first, last = period_of(budget.paused_from, self.every)
        if budget.paused_from not in (first, budget.starts_on):
            days = [first, last + timedelta(days=1)]
            if first < self.today:
                days = days[1:]
                days.append(period_of(days[0], self.every)[1] + timedelta(days=1))
            self.refuse_day(f"A pause starts on the first day of a {self.every}.", days, "paused_from")
        if budget.paused_until is None:
            return
        if budget.paused_until < budget.paused_from:
            # Resumed before it began
            budget.paused_from = budget.paused_until = None
            return
        first, last = period_of(budget.paused_until, self.every)
        if budget.paused_until != last:
            days = [day for day in (first - timedelta(days=1), last) if day >= budget.paused_from]
            self.refuse_day(f"A pause ends on the last day of a {self.every}.", days, "paused_until")

    def check_time(self):
        """A month with time or expenses can't be left out. Months that ended stay as they are during a pause."""
        budget = self.budget
        if budget._state.adding or not {"ends_on", "paused_from", "paused_until"} & self.moved:
            return
        for period in budget.periods.exclude(state=PeriodState.SKIPPED):
            is_stopped = "ends_on" in self.moved and budget.ends_on and period.starts_on > budget.ends_on
            if not is_stopped and not (period.ends_on >= self.today and is_paused(budget, period.starts_on)):
                continue
            field = "ends_on" if is_stopped else "paused_from"
            self.check_invoiced(period, field)
            days = {"date__range": (period.starts_on, period.ends_on)}
            time = live_time().filter(service__budget=budget, **days)
            minutes = sum(time.values_list("minutes", flat=True))
            if minutes:
                what, move = duration(minutes), "that time"
            elif budget.expenses.filter(**days).exists():
                what, move = "expenses", "them"
            else:
                continue
            refuse(
                f"{at_the_start(period_name(period.starts_on, self.every))} has {what} on it. "
                f"Move {move} first, or pick a later {self.every}.",
                field=field,
            )


class BudgetsEndpoint(FinishingView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """Budgets with what's left, the ones that need a look first."""
        serializer = BudgetFilterSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        budgets = list(self.budgets().filter(**serializer.validated_data))
        asked = WithProfitSerializer(data=request.query_params)
        asked.is_valid(raise_exception=True)
        with_profit = asked.validated_data["with_profit"] and self.money.sees_all
        sums, deals = budget_sums(budgets, self.today, with_cost=with_profit), self.deals_of(budgets)
        rows = [
            {
                **budget_data(budget, sums[budget.id], self.money.sees(budget), deal=deals.get(budget.id)),
                **(profit_columns(sums[budget.id]) if with_profit else {}),
            }
            for budget in budgets
        ]
        rows.sort(key=attention_order)
        return Response({"can_create": self.money.sees_some, "budgets": rows})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        if not self.money.sees_some:
            raise PermissionDenied("Ask an admin if you need to make budgets.")
        serializer = NewBudgetSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            workspace = Workspace.objects.get(slug=slug)
            budget = Budget(workspace=workspace, number=next_number(workspace, "budget", self.today))
            BudgetSaver(request.user, self.money).save(budget, data)
            add_lines(budget, data.get("lines", []))
            arrange_periods(budget)
            if data.get("from_monthly_hours"):
                self.replace_monthly_hours(budget)
            if data.get("state") == BudgetState.FINISHED:
                finish_budget(budget.id, money=self.money)
        return self.detail(budget.id, status.HTTP_201_CREATED)

    def replace_monthly_hours(self, budget):
        """The client had a number of hours a month, and this budget says it from now on."""
        if not self.money.sees_all:
            raise PermissionDenied("Ask an admin to replace the monthly hours of this client.")
        budget.client.monthly_hours = None
        budget.client.save(update_fields=["monthly_hours", "updated_at", "updated_by"])


class BudgetEndpoint(FinishingView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        return self.detail(budget_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, budget_id):
        serializer = BudgetSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        is_locked = bool(set(data) - ALWAYS)
        # It has its own checks, here as well as in finish/
        state = data.pop("state", None)
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, is_locked_when_finished=is_locked, for_update=True)
            refuse_proposed(budget)
            if state == BudgetState.ACTIVE and budget.state != state:
                reopen_budget(budget.id, money=self.money)
                budget = self.get_budget(budget_id)
            if data:
                BudgetSaver(request.user, self.money).save(budget, data)
            if state == BudgetState.FINISHED and budget.state != state:
                finish_budget(budget.id, money=self.money)
        return self.detail(budget_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, budget_id):
        """The hours stay with the project, and can go on another budget."""
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, is_locked_when_finished=False, for_update=True)
            refuse_proposed(budget)
            self.refuse_from_deal(budget)
            check_can_delete_budget(budget)
            # Only the line goes. Approved hours stay approved, so nobody has to look at them again
            time = TimeEntry.objects.filter(service__budget=budget)
            # Work without hours of its own goes with the line, and the hours that were planned for the rest stay
            planned = WorkItemService.objects.filter(service__budget=budget, planned_minutes__isnull=False)
            expenses = Expense.objects.filter(budget=budget)
            links = [note_links(rows, "service") for rows in (time, planned, expenses)]
            links.append(note_links(expenses, "budget"))
            for rows in (time, planned):
                rows.update(service=None, updated_at=timezone.now())
            let_go(budget)
            record_activity(budget, "deleted", actor=request.user)
            put_away(budget, by=request.user, links=sum(links, []))
        return Response(status=status.HTTP_204_NO_CONTENT)

    def refuse_from_deal(self, budget):
        """The deal would lose its prices, and what was agreed with the client."""
        if Deal.objects.filter(budget=budget).exists():
            deal = self.deals_of([budget]).get(budget.id)
            name = f"the deal {deal['name']}" if deal else "a deal"
            refuse(f"This budget comes from {name}, so it stays. Finish it instead.")


class BudgetTimeBaseView(BudgetDetailView):
    def in_asked_month(self, budget, entries):
        """Only the time of ``?period=``, if somebody asked for one."""
        if not self.period_id:
            return entries
        period = budget.periods.exclude(state=PeriodState.SKIPPED).get(pk=self.period_id)
        return entries.filter(date__range=(period.starts_on, period.ends_on))

    def respond(self, budget, entries):
        serializer = PageSerializer(data=self.request.query_params)
        serializer.is_valid(raise_exception=True)
        offset, limit = serializer.validated_data["offset"], serializer.validated_data["limit"]
        slug = budget.workspace.slug
        clients = ProjectClients(slug)
        entries = entries.order_by("-date", "-created_at", "id")
        ids = list(entries.values_list("id", flat=True)[offset : offset + limit])
        page = entries.filter(id__in=ids)
        worths = entry_worths(page, clients, self.today) if self.money.sees(budget) else None
        rows = entries_data(page, clients, self.request.user, slug, worths)
        return Response({"total": entries.count(), "entries": rows})


class BudgetTimeEndpoint(BudgetTimeBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        """The time on this budget, the newest first."""
        budget = self.get_budget(budget_id)
        entries = entries_with_client(slug).filter(service__budget=budget)
        return self.respond(budget, self.in_asked_month(budget, entries))


class BudgetUnplacedEndpoint(BudgetTimeBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        """Time in this project that isn't on a budget."""
        budget = self.get_budget(budget_id)
        return self.respond(budget, self.in_asked_month(budget, unplaced_time(budget, self.money.is_admin)))

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        """Put that time on a line, many entries at once."""
        serializer = PlaceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            refuse_proposed(budget)
            if budget.project_id and not self.can_place_time(budget):
                raise PermissionDenied("Ask someone in this project to place its time.")
            lines = budget.services.select_for_update()
            line = lines.filter(pk=serializer.validated_data["service_id"], closed_at__isnull=True).first()
            if line is None:
                refuse("Pick a line that's open.", field="service_id")
            entries = unplaced_time(budget, self.money.is_admin).filter(id__in=serializer.validated_data["entry_ids"])
            if budget.kind == BudgetKind.RETAINER:
                # A line that was added in July has no June
                entries = entries.filter(in_a_month(line, OuterRef("date"), with_closed=self.money.is_admin))
            rows = list(entries.select_related("workspace", "approved_by", "service__budget"))
            for lock in locks_for(rows, request.user).values():
                check_locks([lock], {"service_id"})
            entries = [(entry.id, entry.date, entry.minutes, entry.billable_minutes) for entry in rows]
            TimeEntry.objects.filter(id__in=[entry.id for entry in rows]).update(
                service=line, updated_at=timezone.now()
            )
            line.budget = budget
            if refusal := room_to_place(line, [counts for _, *counts in entries]):
                # Undoes it too
                refuse(refusal, field="entry_ids")
            budget_changed(budget.id)
        return self.detail(budget_id)
