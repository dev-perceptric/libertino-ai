# Project overview

A page that answers "how is this project going?" for the team, and lets the team tell the client.

## What people see

- **Overview**, the first link under each project, for admins and members. Guests don't get it, because it shows hours.
- A strip with health, progress, deadline, work waiting for the client and this month's time.
- **Needs attention**: reviews the client hasn't answered (longest wait first), late work, and work due in the next six days. Eight at most. Each row has one button: remind the client, or start the timer.
- **Details**: client, lead, team, start and deadline. Project admins set the dates right there.
- **Updates**: on track, at risk or off track, with a note. The newest one is the project's health.

## Rules

- An update belongs to the team, or to the team and one client of the project. The client reads the latest shared update of each project at the top of their portal. Access ends when the client leaves the project.
- With one client in the project, sharing is one ticked box. With more, the author picks who reads it.
- People change and delete their own updates. Project admins can do it for everyone's.
- A client gets a reminder about a review at most once a day, and never within a day of the review itself.
- "19h of 30h for this client" counts all the client's projects, so only people who see all of them get it.
- The browser sends its own date, so "late" and "this month" follow the reader's day.
- Cancelled work doesn't count toward progress.

## Where it lives

- `ProjectUpdate`, `Project.start_date`, `Project.target_date`, `ReviewRound.reminded_at` (migration 0131)
- `plane/app/views/project_overview.py`, plus the reminder in `views/portal/team.py` and `portal/<slug>/updates/`
- `apps/web/components/project-overview/`, and `client-portal/portal/updates.tsx` for the client

## Left for later

Comments on updates, reminders to post one, and email to the client about a new update.
