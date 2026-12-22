# Client portal: design

Approved in chat on 2026-12-22, with one steer: keep it in the current Libertino style.

## Intent

An agency's client asks for something, the team does it in Libertino as usual, and the client approves it.
First users: the owner's own agency clients. Version one covers that path only.

Non-goals for now: billing, custom domains, chat, pinned file comments, credits, reminders, requests by email.

Anti-goal: a client ever seeing another client, the team's private notes, or the team list.

## Approaches

1. **Guest accounts with a hidden UI.** Fast to show. Guest rules live in about 40 backend files, so every feature
   would need its own "hide this" rule and one miss leaks data.
2. **A separate portal inside Libertino (picked).** Clients are never workspace or project members, so every existing
   endpoint already refuses them. A small new API returns only named fields.
3. **A separate app.** As safe as 2, with one more program to run and keep in style.

## Rules

- `/api/portal/<slug>/` is the only API clients use. Each view resolves the caller's active `ClientContact` rows first,
  and each response is built from its own field list, so a new work item field never reaches clients by accident.
- A client sees a work item only when it belongs to their company and is shared. Requests they sent are always shared.
- Clients see: title, status, due date, their own answers, files sent for review, public comments.
- Never sent: description, priority, estimates, labels, assignees, sub-items, cycles, private comments, other companies.
- People at one company see each other's requests.
- Reviews: one open round at a time. The first decision wins (row lock), and a decision can't be changed. Requesting
  changes needs a note. Approving moves the item to the first completed state, asking for changes to the first started one.
- Work still waiting in Intake can't be sent for review.
- "View as client" is read-only and for workspace admins.
- Files keep the existing limits. The portal checks access on every download, then redirects to a short-lived link.

## Client status

| Client sees       | When                                                |
| ----------------- | --------------------------------------------------- |
| Closed            | Intake declined or marked duplicate, item cancelled |
| Needs your review | A review round has no decision                      |
| Done              | State group `completed`                             |
| In progress       | State group `started`                               |
| Received          | Anything else                                       |

## Data (`db/models/portal.py`)

`PortalSettings`, `ClientCompany`, `ClientCompanyProject`, `ClientContact` (an open invitation is a contact without a
user), `RequestType`, `ClientWorkItem` (one per work item), `ReviewRound`.

A request is a normal work item in Intake. Its answers live on `ClientWorkItem` only. The team reads them in a card above
the description, so a client's edit never overwrites what the team wrote.

## Screens

- Client: `/portal/<slug>` with Home, Requests, Files, request detail, new request, and the join page.
- Team: "Clients" in the workspace sidebar, "Client portal" in workspace settings, and a "Client" section on work items
  (share switch, reviews). Declining a client's request asks for a reason.
- Clients never see the app's settings, so their account menu holds the language choice.
- All of it uses the existing shell, propel components, tokens and icons. The portal shows the workspace logo and one
  accent color picked in settings.

## Email

One background task, called at the end of `issue_activity`, compares the client status with the last one we told the
client about, so any way of changing a work item sends the right email once. Public comments and review rounds send
their own. Links open the exact page after a code sign-in.

## Left to the builder

Copy, component layout, and the order of screens inside a stage.

## The simpler version

The first version felt complicated: three setup steps before a client could do anything, and a share switch on every work
item. The owner approved a clickable demo of this version and asked for it on a branch.

- **One form.** Company name, email, project. By default Libertino makes a project for the client, opens it to them and
  sends the invitation. An existing project works too, with a choice between new work items only and all of them.
- **Work is shared by default.** What the team adds to a client's project shows up in the portal, and each work item can
  be hidden. `ClientCompany.shares_new_work` holds the choice, and `share_new_work()` runs from `Issue.save`. Clients from
  before this version keep sharing by hand until someone turns the switch on.
- **Never by default when it could reach the wrong client.** With two clients in a project nothing is shared by itself,
  and the client page doesn't list that project's hidden work.
- A sub-item follows its parent, so hiding a work item also hides what the team adds under it later.
- Work in Intake joins once it's accepted. Drafts never do.
- **A general request form** (title, details, date, files) is there until the agency adds its own request types.
- **One client page** with Requests, Files and People. New requests are accepted or declined right there, and a count
  shows next to "Clients" in the sidebar. The create form says when a client will see the new work item.
- Progress emails only go out for what the client asked for. Reviews and replies always send one.

Approaches: sharing whole projects instead of work items would drop the per-item table, but one private item would then
need its own project. Keeping the item table and filling it by default gives the same ease and keeps the hide button.

## Wizards instead of popups

The owner found the popups old-fashioned and asked for a guided setup with movement, in the style of Typeform.

- **`Wizard` in `@plane/blocks/wizard`** fills the screen and asks one question at a time. It shows progress, takes the
  keyboard (Enter, Ctrl or ⌘ + Enter, letters for choices) and asks before throwing answers away.
- **Used where someone starts something:** inviting a client, inviting a person, sending a version for review, and a
  client's own request. Editing something that's already there stays a short form, because people change one field there.
- A picked answer moves on by itself, except on the last question, so nothing is sent by accident.
- Errors from the server take people back to the question they belong to.
- Movement is plain CSS (`@starting-style`), so there's no animation library. Older browsers show each question without
  it, and so does the "reduce motion" setting.
