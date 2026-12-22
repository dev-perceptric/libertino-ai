# Dashboards

A page that answers "how is the agency doing?" across all projects, with charts people can change.

## What people see

- **Dashboards** in the sidebar, for admins and members. Guests and clients don't get it.
- A ready-made **Agency overview** with eight charts is there on the first visit, so nobody starts from an empty page.
- **Edit** turns the page into a draft. Drag a chart to move it, pull its right edge to change its width, or use the buttons on the chart. **Done** saves, **Cancel** goes back.
- A chart takes three choices: what to count, what to split it by, and how to show it. It names itself unless someone types a name.
- The name in the header switches between dashboards and starts a new one.

## Rules

- Everyone on the team can open every dashboard. Admins can change all of them, members only their own. The ready-made one belongs to nobody, so only admins change it.
- Two people can see different numbers on the same dashboard: work items only count from projects the reader is on. Hours follow the same rule as the Time page.
- Only admins see what time is worth. Members see "Only admins can see this" in that chart, and the server refuses the numbers.
- "Finished", hours and worth cover this month, or the last five weeks when split by week. Open, waiting and late are about right now.
- Deleting the last dashboard brings the ready-made one back.
- Small slices are added up: bars stop at eight rows, donuts at five. Every value is also written as text.
- 30 charts at most per dashboard.

## Where it lives

- `Dashboard` (migration 0132), with the charts as JSON
- `plane/utils/dashboard.py` counts, `plane/app/views/dashboard.py` checks who may see and change what
- `apps/web/components/dashboards/`

## Left for later

Private dashboards, public links, PDF export and other date ranges.
