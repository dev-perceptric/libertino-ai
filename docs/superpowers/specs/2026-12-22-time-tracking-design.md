# Time tracking

## Why

Agencies sell hours. They need to see where the hours go, which clients use more than they pay for, and what the time is worth, without a second tool.

## What people get

- **Timer.** Start it on a work item; it shows in the top bar on every page. One running timer per person. Starting another offers to save the first. Stopping asks what to save, and the timer keeps going until the time is saved or thrown away.
- **Log time.** Add hours afterwards, from the work item or the Time page.
- **Time page.** Hours for a week or a month, by client, person or project, with every entry below and a CSV download.
- **Per client.** An optional hourly rate and an optional number of hours per month. The Time page shows how many of those hours are left.
- **Currency.** One per workspace, in the general settings.

## Who sees what

|                            | Admins     | Members                                         | Guests and clients |
| -------------------------- | ---------- | ----------------------------------------------- | ------------------ |
| Log their own time         | yes        | yes                                             | no                 |
| See hours                  | all        | projects they work in                           | no                 |
| Change or delete entries   | everyone's | their own                                       | no                 |
| Hourly rates and worth     | yes        | no                                              | no                 |
| A client's hours per month | yes        | when they can see all of that client's projects | no                 |

The API leaves the money out for everyone but admins; the app doesn't only hide it.

## How it works

- `TimeEntry` holds a day, whole minutes (1 minute to 24 hours), a note and whether it's billable. It keeps the work item's name, so hours outlive a deleted work item.
- `Timer` is unique per person and workspace. It stores the seconds counted before the last pause plus when it was last resumed, so it survives closing the browser.
- An entry's client is worked out when it's read: the client the work item belongs to, or else the project's only client. Moving work to another client moves its hours along.
- Worth uses the client's current rate. Changing a rate changes past months too.
- A timer that ran for more than 24 hours can't be saved without checking it, because it was most likely forgotten.

## Approaches

1. **Entries on work items, with a timer on the server (chosen).** Fits how people already work here, and the timer follows them between computers.
2. A weekly timesheet. Quicker for filling in a whole week, but it hides what the time was for. It can be added on top of the same entries.
3. Connecting an outside time tracker. Less to build, but the hours would live apart from clients and the portal.

## Left for later

Approvals, automatic stop, rates per person, invoices from hours, showing hours in the client portal.
