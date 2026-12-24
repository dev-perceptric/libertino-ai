# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours that are left to plan. No amounts in here, so everyone on the team reads it for the budgets they can open."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.planning.base import TEAM, DayField, PlanBaseView, checked, same_error
from plane.app.views.planning.bookings import PICK_DAYS, PICK_PROJECT
from plane.db.models import Booking, BookingDivide, BudgetState, ClientCompany, Issue, Placeholder, WorkspaceMember
from plane.utils.api import asked_page
from plane.utils.approvals import today_of
from plane.utils.left_to_plan import (
    Bookings,
    not_planned,
    project_bars,
    rooms_for_booking,
    sees_every_maybe,
    sold_lines,
)
from plane.utils.modules import module_is_off, module_on
from plane.utils.money import Money
from plane.utils.planning.errors import BookingError
from plane.utils.planning.lines import BookingLines
from plane.utils.planning.saver import NO_HOURS, check_days

MAX_PROJECTS = 200
MAX_PEOPLE = 200
HOW_MANY = f"Ask for between 1 and {MAX_PROJECTS} projects."


class ReaderSerializer(serializers.Serializer):
    today = DayField("Send today as a date.", required=False)


class ListSerializer(serializers.Serializer):
    client = serializers.UUIDField(required=False)
    project = serializers.UUIDField(required=False)


class AskedSerializer(serializers.Serializer):
    """The booking someone is making or changing, as far as it's filled in."""

    project = serializers.UUIDField(error_messages=same_error(PICK_PROJECT))
    client = serializers.UUIDField(required=False)
    issue = serializers.UUIDField(required=False)
    # Several people get the same booking each
    user = serializers.ListField(child=serializers.UUIDField(), max_length=MAX_PEOPLE, required=False)
    placeholder = serializers.ListField(child=serializers.UUIDField(), max_length=MAX_PEOPLE, required=False)
    first = DayField(PICK_DAYS, required=False)
    last = DayField(PICK_DAYS, required=False)
    divide = serializers.ChoiceField(choices=BookingDivide.choices, default=BookingDivide.FULL)
    minutes = serializers.IntegerField(
        required=False,
        min_value=1,
        max_value=731 * 24 * 60,
        error_messages=same_error(NO_HOURS, "min_value", "max_value"),
    )
    # The one that's being changed. It isn't counted
    booking = serializers.UUIDField(required=False)

    def validate(self, data):
        if ("first" in data) != ("last" in data):
            raise serializers.ValidationError(PICK_DAYS)
        return data


class LeftBaseView(PlanBaseView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not module_on(kwargs["slug"], "budgets"):
            raise module_is_off()
        today = checked(ReaderSerializer(data=request.query_params)).get("today")
        self.today = today or today_of(request.user)

    def budgets(self, request, slug):
        return Money(request.user, slug).budgets().select_related("client__workspace", "workspace", "project")


def room_data(room, bookings, sees_maybe) -> dict:
    data = {
        "first": room.first,
        "last": room.last,
        "planned_minutes": room.planned,
        "worked_minutes": room.worked,
        "booked_minutes": room.booked.firm,
        "maybe_minutes": room.booked.maybe,
        "left_minutes": room.left,
        "asked_minutes": bookings,
        "has_hidden": room.booked.has_hidden,
    }
    if not sees_maybe:
        del data["maybe_minutes"]
    return data


class BookingLinesEndpoint(LeftBaseView):
    """The lines to choose from while booking someone, with the hours left on each."""

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        access, asked = self.access(request, slug), checked(AskedSerializer(data=request.query_params))
        project = access.projects().filter(id=asked["project"]).first()
        if project is None:
            raise BookingError("There's no project here that you can open.", 404)
        lines, clients = BookingLines(request.user, slug), None
        issue = self.issue(access, asked.get("issue"))
        clients = lines.clients(project.id, issue)
        if "client" in asked:
            if not ClientCompany.objects.filter(workspace=access.workspace, id=asked["client"]).exists():
                raise BookingError("There's no client here that you can open.", 404)
            # What the work item says goes first
            clients = clients if issue else [client_id for client_id in clients if client_id == asked["client"]]
        offered = lines.offered(project.id, clients)
        first, last = asked.get("first"), asked.get("last")
        new = self.new_bookings(access, project, asked)
        changed = access.bookings().filter(id=asked.get("booking")).select_related("service__budget").first()
        without = changed.id if changed else None
        bookings = Bookings(access, [line.id for line in offered], self.today, without=without)
        rooms = rooms_for_booking(offered, self.today, bookings, first, last)
        # What it's saved with when nobody picks one
        if changed:
            picked = lines.pick_again(changed, project.id, issue, first or self.today)
        else:
            picked = lines.pick(project.id, clients, first or self.today)
        sees_maybe = sees_every_maybe(access)

        def asked_of(line, room):
            for booking in new:
                booking.service_id = line.id
            return bookings.asked(new, room.first, room.last)

        return Response(
            {
                "picked_id": str(picked.id) if picked else None,
                "lines": [
                    {
                        "id": str(line.id),
                        "name": line.name,
                        "budget_id": str(line.budget_id),
                        "budget_name": line.budget.name,
                        "client_name": line.budget.client.name,
                        "is_outside": is_outside(line.budget, first, last),
                        "ends_on": line.budget.ends_on,
                        "rooms": [room_data(room, asked_of(line, room), sees_maybe) for room in rooms.get(line.id, ())],
                    }
                    for line in offered
                ],
            }
        )

    @staticmethod
    def issue(access, issue_id):
        if not issue_id:
            return None
        rows = Issue.objects.filter(workspace=access.workspace, project__in=access.projects())
        issue = rows.filter(id=issue_id).first()
        if issue is None:
            raise BookingError("There's no work item here that you can open.", 404)
        return issue

    @staticmethod
    def new_bookings(access, project, asked) -> list[Booking]:
        """The bookings as they would be. None while it isn't clear for whom or when."""
        users, placeholders = set(asked.get("user", ())), set(asked.get("placeholder", ()))
        members = WorkspaceMember.objects.filter(workspace=access.workspace, member__in=users)
        if members.values("member").distinct().count() != len(users):
            raise BookingError("This person isn't in your workspace.", 404)
        if Placeholder.objects.filter(workspace=access.workspace, id__in=placeholders).count() != len(placeholders):
            raise BookingError("This placeholder isn't there anymore.", 404)
        if "first" not in asked:
            return []
        check_days(asked["first"], asked["last"])
        divide, minutes = asked["divide"], asked.get("minutes")
        if divide != BookingDivide.FULL and not minutes:
            return []
        whom = [{"user_id": user_id} for user_id in users] + [{"placeholder_id": pk} for pk in placeholders]
        days = {"first_day": asked["first"], "last_day": asked["last"]}
        return [
            Booking(workspace=access.workspace, project=project, divide=divide, minutes=minutes, **who, **days)
            for who in whom
        ]


def is_outside(budget, first, last) -> bool:
    """Days before the budget starts or after it ends. Fine to book, good to know."""
    if not first:
        return False
    return bool((budget.starts_on and first < budget.starts_on) or (budget.ends_on and last > budget.ends_on))


class ProjectBarsEndpoint(LeftBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        asked = [value for value in request.query_params.get("ids", "").split(",") if value]
        field = serializers.ListField(child=serializers.UUIDField(), min_length=1, max_length=MAX_PROJECTS)
        try:
            ids = field.run_validation(asked)
        except serializers.ValidationError:
            raise BookingError(HOW_MANY)
        access = self.access(request, slug)
        project_ids = list(access.projects().filter(id__in=ids).values_list("id", flat=True))
        budgets = self.budgets(request, slug).filter(project__in=project_ids)
        bars = project_bars(project_ids, budgets, self.today, access)
        if not sees_every_maybe(access):
            for bar in bars.values():
                del bar["maybe_minutes"]
        return Response({str(project_id): bar for project_id, bar in bars.items()})


class NotPlannedEndpoint(LeftBaseView):
    """Sold work without people, the soonest first."""

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        page, asked = asked_page(request), checked(ListSerializer(data=request.query_params))
        budgets = self.budgets(request, slug)
        for name, value in asked.items():
            budgets = budgets.filter(**{f"{name}_id": value})
        rows = not_planned(budgets, self.today, self.access(request, slug))
        # Without anything sold, an empty list isn't good news
        has_sold = bool(rows) or sold_lines(self.budgets(request, slug).filter(state=BudgetState.ACTIVE)).exists()
        return Response(
            {
                "results": [self.row_data(room) for room in rows[page]],
                "total": len(rows),
                "total_minutes": sum(room.to_place for room in rows),
                "has_sold": has_sold,
            }
        )

    @staticmethod
    def row_data(room) -> dict:
        budget = room.line.budget
        return {
            "line_id": str(room.line.id),
            "line_name": room.line.name,
            "budget_id": str(budget.id),
            "budget_name": budget.name,
            "client_name": budget.client.name,
            "project_id": str(budget.project_id) if budget.project_id else None,
            "project_name": budget.project.name if budget.project_id else None,
            "first": room.first,
            "last": room.last,
            "left_minutes": room.left,
            "placeholder_minutes": room.booked.on_placeholders,
            "placeholders": sorted(room.booked.placeholders, key=str.lower),
            "has_hidden": room.booked.has_hidden,
        }
