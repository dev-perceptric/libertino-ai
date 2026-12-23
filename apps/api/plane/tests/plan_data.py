# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A busy agency for measuring the plan: ``fill_plan(workspace)`` from a shell or a test."""

from datetime import date, timedelta

from plane.db.models import (
    Booking,
    Holiday,
    HolidayCalendar,
    Placeholder,
    Project,
    ProjectMember,
    User,
    WorkingHours,
    WorkspaceMember,
)


def fill_plan(workspace, people=60, weeks=26, projects=30, first=date(2027, 1, 4)) -> None:
    """People with about 2,500 bookings on projects, a tenth of them maybe. The same every time."""
    mark = f"plan-{workspace.slug}"
    users = [
        User(email=f"{mark}-{number}@plan.test", username=f"{mark}-{number}", first_name=f"Plan {number}")
        for number in range(people)
    ]
    User.objects.bulk_create(users)
    WorkspaceMember.objects.bulk_create(WorkspaceMember(workspace=workspace, member=user, role=15) for user in users)
    rows = [
        Project(
            workspace=workspace,
            name=f"Plan project {number}",
            identifier=f"PL{number}",
            timezone="UTC",
            # A tenth is private
            network=0 if number % 10 == 9 else 2,
        )
        for number in range(projects)
    ]
    Project.objects.bulk_create(rows)
    ProjectMember.objects.bulk_create(
        ProjectMember(workspace=workspace, project=project, member=user, role=15)
        for place, user in enumerate(users)
        for number, project in enumerate(rows)
        if (place + number) % 5 == 0
    )
    calendar, _ = HolidayCalendar.objects.get_or_create(
        workspace=workspace, is_default=True, defaults={"name": "Plan holidays", "country": "PL"}
    )
    Holiday.objects.bulk_create(
        Holiday(calendar=calendar, workspace=workspace, date=first + timedelta(days=30 * number + 2), name="Holiday")
        for number in range(weeks // 5)
    )
    WorkingHours.objects.bulk_create(
        WorkingHours(workspace=workspace, user=user, starts_on=first, minutes=[480] * 4 + [240, 0, 0])
        for user in users[::4]
    )
    designer = Placeholder.objects.create(workspace=workspace, name="Designer", minutes_per_week=2400)
    bookings = []
    for week in range(weeks):
        monday = first + timedelta(weeks=week)
        for place, user in enumerate([*users, None]):
            # Two in two of three weeks, one in the others
            for turn in range(2 if (week + place) % 3 else 1):
                number = len(bookings)
                divide = ("full", "per_day", "total")[number % 3]
                start = monday + timedelta(days=(turn * 2) % 5)
                bookings.append(
                    Booking(
                        workspace=workspace,
                        project=rows[(place * 7 + turn + week) % projects],
                        user=user,
                        placeholder=None if user else designer,
                        first_day=start,
                        last_day=start + timedelta(days=(0, 1, 4, 11)[number % 4]),
                        divide=divide,
                        minutes={"full": None, "per_day": 180, "total": 1000}[divide],
                        is_firm=number % 10 != 0,
                    )
                )
    Booking.objects.bulk_create(bookings, batch_size=500)
