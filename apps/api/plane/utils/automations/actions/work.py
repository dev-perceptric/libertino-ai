# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Changes to work items: one that's there, a new one, and comments."""

# Django imports
from django.utils.html import escape

# Module imports
from plane.app.serializers import IssueCommentSerializer, IssueCreateSerializer
from plane.db.models import (
    ClientCompanyProject,
    Issue,
    IssueAssignee,
    IssueLabel,
    Label,
    Module,
    ModuleIssue,
    Project,
    ProjectMember,
    State,
)
from plane.utils.automations.actions.base import (
    Action,
    Fail,
    NewWork,
    Plan,
    Skip,
    new_epoch,
    record_change,
    tell_webhooks,
)
from plane.utils.automations.actions.client import (
    has_client_message,
    knows_record,
    shared_item,
    take_client_message,
    take_progress_email,
)
from plane.utils.automations.dates import as_day, day_after
from plane.utils.automations.parts.base import full_url, team_ids
from plane.utils.automations.people import find
from plane.utils.client_portal import companies_for_project, person_name
from plane.utils.time_tracking import team_project_ids, work_item_label

MAX_NAME = 255


def as_html(text):
    return f"<p>{escape(text).replace(chr(10), '<br>')}</p>"


def locked(issue):
    """The work item as it is now. Another change to it waits until this one is saved."""
    issues = Issue.objects.select_for_update(of=("self",)).select_related("state", "project__workspace")
    return issues.get(pk=issue.pk)


def assignable(people, project):
    """Who of them can be assigned in this project, and the names of the others."""
    ids = set(
        ProjectMember.objects.filter(
            project=project, member_id__in=[person.id for person in people], role__gte=15, is_active=True
        ).values_list("member_id", flat=True)
    )
    return (
        [person for person in people if person.id in ids],
        [person_name(person) for person in people if person.id not in ids],
    )


def sees_new_work(project):
    """The client who can see whatever is made in this project, or None. The same question as ``share_new_work``."""
    companies = list(companies_for_project(project.id)[:2])
    return companies[0] if len(companies) == 1 and companies[0].shares_new_work else None


def save(serializer):
    if not serializer.is_valid():
        raise Fail("not_allowed")
    return serializer.save()


class Change(Action):
    key = "change"
    changes_record = True

    def plan(self, data, run):
        issue = locked(run.about.work_item(run.record))
        plan = Plan(data={"issue": issue, "save": {}, "fields": [], "module": None})
        for field in ("state", "people", "dates", "priority", "labels", "module"):
            getattr(self, f"plan_{field}")(data, issue, run, plan)
        if not plan.changes:
            if plan.notes:
                raise Skip(plan.notes[0]["code"], **plan.notes[0]["params"])
            raise Skip("already_so")
        return plan

    def changes(self, plan, field, old, new, **save):
        plan.changes.append({"field": field, "old": old, "new": new})
        plan.data["save"] |= save

    def plan_state(self, data, issue, run, plan):
        wanted = data.get("state")
        if not wanted:
            return
        if issue.state.group == "triage":
            # Moving it would be accepting the request, and that's for a person
            plan.note("waiting_request")
            return
        if "group" in wanted:
            if issue.state.group == wanted["group"]:
                return
            states = State.objects.filter(project=issue.project, group=wanted["group"])
            new = states.order_by("-default", "sequence").first()
        else:
            new = State.objects.filter(project=issue.project, pk=wanted["id"]).first()
        if new is None:
            plan.note("no_state")
        elif new.id != issue.state_id:
            self.changes(plan, "state", issue.state.name, new.name, state_id=str(new.id))

    def plan_people(self, data, issue, run, plan):
        wanted = data.get("people")
        if not wanted:
            return
        people, outside = assignable(find(wanted["who"], run.about, run.record, run.ctx), issue.project)
        if outside:
            plan.note("not_on_project", names=outside)
        rows = IssueAssignee.objects.filter(issue=issue).select_related("assignee").order_by("created_at")
        now = [row.assignee for row in rows]
        new = people if wanted["how"] == "set" else [*now, *(person for person in people if person not in now)]
        if people and {person.id for person in new} != {person.id for person in now}:
            self.changes(
                plan,
                "person",
                ", ".join(map(person_name, now)),
                ", ".join(map(person_name, new)),
                assignee_ids=[str(person.id) for person in new],
            )
            plan.data["before_people"] = [str(person.id) for person in now]

    def plan_dates(self, data, issue, run, plan):
        due, start, changed = issue.target_date, issue.start_date, {}
        if rule := data.get("due_date"):
            due = day_after(rule, issue.target_date, run.ctx)
            if due is None:
                plan.note("no_due_date")
                due = issue.target_date
            elif due != issue.target_date:
                changed["due_date"] = (issue.target_date, due)
        if rule := data.get("start_date"):
            # Counted from the new due date, when this rule sets that too
            start = day_after(rule, due, run.ctx)
            if start is None:
                plan.note("no_due_date")
            elif start != issue.start_date:
                changed["start_date"] = (issue.start_date, start)
        if changed and start and due and start > due:
            plan.note("dates_crossed", start=as_day(start), due=as_day(due))
            return
        for field, (old, new) in changed.items():
            column = "target_date" if field == "due_date" else field
            self.changes(plan, field, as_day(old), as_day(new), **{column: new.isoformat()})

    def plan_priority(self, data, issue, run, plan):
        new = data.get("priority")
        if new and new != issue.priority:
            self.changes(plan, "priority", issue.priority, new, priority=new)

    def plan_labels(self, data, issue, run, plan):
        wanted = data.get("labels")
        if not wanted:
            return
        now = {
            str(row.label_id): row.label.name
            for row in IssueLabel.objects.filter(issue=issue, label__deleted_at__isnull=True).select_related("label")
        }
        asked = {
            str(label.id): label.name for label in Label.objects.filter(project=issue.project, id__in=wanted["ids"])
        }
        new = asked if wanted["how"] == "set" else {**now, **asked}
        if asked and new.keys() != now.keys():
            self.changes(plan, "label", ", ".join(now.values()), ", ".join(new.values()), label_ids=list(new))
            plan.data["before_labels"] = list(now)

    def plan_module(self, data, issue, run, plan):
        if not data.get("module"):
            return
        module = Module.objects.filter(project=issue.project, pk=data["module"]).first()
        rows = ModuleIssue.objects.filter(issue=issue, module__deleted_at__isnull=True).select_related("module")
        now = {row.module_id: row.module.name for row in rows}
        if module and module.id not in now:
            self.changes(plan, "module", ", ".join(now.values()), ", ".join([*now.values(), module.name]))
            plan.data["module"] = module

    def do(self, plan, run):
        issue, data, epoch = plan.data["issue"], plan.data["save"], new_epoch()
        if data:
            before = {
                "state_id": str(issue.state_id),
                "priority": issue.priority,
                "target_date": issue.target_date,
                "start_date": issue.start_date,
                "assignee_ids": plan.data.get("before_people", []),
                "label_ids": plan.data.get("before_labels", []),
            }
            save(IssueCreateSerializer(issue, data=data, partial=True, context={"project_id": issue.project_id}))
            record_change(run, "issue.activity.updated", issue, data, before, epoch)
            tell_webhooks(run, "issue", issue.id, data, before)
        if "state_id" in data and not take_progress_email(issue, run):
            plan.note("progress_not_sent")
        if module := plan.data["module"]:
            ModuleIssue.objects.create(issue=issue, module=module, project=issue.project)
            record_change(run, "module.activity.created", issue, {"module_id": str(module.id)}, epoch=epoch)
        run.touch(issue.id, [change["field"] for change in plan.changes])
        return {"params": {"changes": plan.changes}, "epoch": epoch, "item_id": str(issue.id)}


class MakeWorkItem(Action):
    key = "make_work_item"

    def project(self, data, run):
        """Where the new work goes. Only to a live project the owner works in."""
        wanted = (data["project"] or {}).get("id")
        if not wanted and run.record is None:
            raise Skip("no_project")
        if not wanted and (project := run.about.project(run.record)):
            wanted = project.id
        if not wanted:
            # A client's only project
            links = ClientCompanyProject.objects.filter(
                company=run.about.client(run.record, run.ctx),
                project__deleted_at__isnull=True,
                project__archived_at__isnull=True,
            )
            ids = list(links.values_list("project_id", flat=True)[:2])
            wanted = ids[0] if len(ids) == 1 else None
        project = (
            Project.objects.filter(pk=wanted, pk__in=team_project_ids(run.owner, run.slug), archived_at__isnull=True)
            .select_related("workspace")
            .first()
        )
        if project is None:
            raise Skip("no_project")
        return project

    def plan(self, data, run):
        project = self.project(data, run)
        plan = Plan()
        # Everyone who works there reads it, and with some clients, the client reads its name
        team, client = team_ids(project), sees_new_work(project)
        name, left_out = run.fill(
            data["name"],
            readers=team,
            client=client is not None,
            record=client is None or knows_record(client, run),
        )
        name = " ".join(name.split())[:MAX_NAME]
        text, also_left_out = run.fill(data.get("text"), readers=team)
        if left_out or also_left_out:
            plan.note("left_out", words=list(dict.fromkeys(left_out + also_left_out)))
        people, outside = assignable(find(data.get("people") or (), run.about, run.record, run.ctx), project)
        if outside:
            plan.note("not_on_project", names=outside)
        due = None
        if data.get("due_date"):
            issue = run.about.work_item(run.record) if run.record else None
            due = day_after(data["due_date"], issue.target_date if issue else None, run.ctx)
            if due is None:
                plan.note("no_due_date")
        labels = Label.objects.filter(project=project, id__in=data.get("labels") or ())
        plan.data = {
            "project": project,
            "save": {
                "name": name or "New work item",
                "description_html": as_html(text) if text else "<p></p>",
                "priority": data.get("priority") or "none",
                "target_date": due.isoformat() if due else None,
                "assignee_ids": [str(person.id) for person in people],
                "label_ids": [str(label.id) for label in labels],
            },
        }
        values = {
            "project": project.name,
            "name": name,
            "text": text,
            "person": ", ".join(map(person_name, people)),
            "due_date": as_day(due),
            "priority": data.get("priority") or "none",
            "label": ", ".join(label.name for label in labels),
        }
        if run.asker and project.id not in team_project_ids(run.asker, run.slug):
            # They try out someone else's rule, and it makes work where they can't look
            values["project"] = values["label"] = ""
            plan.note("hidden_project")
        plan.changes = [{"field": field, "old": "", "new": value} for field, value in values.items() if value]
        if run.is_test:
            run.made[run.index] = NewWork(name, full_url(f"/{run.slug}/"), project)
        return plan

    def do(self, plan, run):
        project, data, epoch = plan.data["project"], plan.data["save"], new_epoch()
        issue = save(
            IssueCreateSerializer(
                data=data,
                context={
                    "project_id": project.id,
                    "workspace_id": project.workspace_id,
                    "default_assignee_id": project.default_assignee_id,
                },
            )
        )
        issue.project = project
        record_change(run, "issue.activity.created", issue, data, epoch=epoch)
        tell_webhooks(run, "issue", issue.id, data)
        run.made[run.index] = NewWork.of(issue, run.slug)
        run.touch(issue.id, ["created"])
        return {"params": {"name": work_item_label(issue)}, "epoch": epoch, "item_id": str(issue.id)}


class Comment(Action):
    key = "comment"

    def plan(self, data, run):
        issue, for_client = run.about.work_item(run.record), bool(data.get("for_client"))
        item = shared_item(issue, run) if for_client else None
        if for_client and item is None:
            raise Skip("not_shared")
        # The whole project reads it
        text, left_out = run.fill(data["text"], client=for_client, readers=team_ids(issue.project))
        if not text.strip():
            raise Skip("nothing_to_say")
        to = item.company.name if item else ""
        return Plan(
            messages=[{"to": to, "subject": "", "text": text, "left_out": left_out}],
            data={"issue": issue, "item": item, "text": text},
        )

    def check(self, plan, run):
        if plan.data["item"] and not has_client_message(plan.data["item"].company, run.ctx):
            raise Skip("client_limit")

    def do(self, plan, run):
        issue, item, epoch = plan.data["issue"], plan.data["item"], new_epoch()
        if item and not take_client_message(item.company, run):
            raise Skip("client_limit")
        data = {"comment_html": as_html(plan.data["text"]), "access": "EXTERNAL" if item else "INTERNAL"}
        serializer = IssueCommentSerializer(data=data)
        if not serializer.is_valid():
            raise Fail("not_allowed")
        comment = serializer.save(
            project_id=issue.project_id,
            issue_id=issue.id,
            actor=run.owner,
            external_source="automation",
            external_id=str(run.run.id),
        )
        # A client who follows this work gets the email that goes with every public comment
        record_change(run, "comment.activity.created", issue, dict(serializer.data), epoch=epoch)
        tell_webhooks(run, "issue_comment", comment.id, data)
        run.touch(issue.id, ["comment"])
        return {"params": {}, "epoch": epoch, "comment_id": str(comment.id), "item_id": str(issue.id)}
