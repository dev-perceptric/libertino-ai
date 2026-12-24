# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Messages to people on the team."""

# Module imports
from plane.utils.automations.access import who_sees_money
from plane.utils.automations.actions.base import Action, Plan, Skip
from plane.utils.automations.notices import say
from plane.utils.automations.people import find, who_can_open
from plane.utils.client_portal import person_name


def tell_everyone(run, key, plan, params_of):
    """One call for everyone who reads the same."""
    by_text = {}
    for person, message in zip(plan.people, plan.messages, strict=True):
        by_text.setdefault((message["subject"], message["text"]), []).append(person)
    project = run.about.project(run.record) if run.record else None
    for (subject, text), people in by_text.items():
        say(
            people,
            run.automation,
            key,
            params_of(text),
            url=plan.data["url"],
            project_id=project.id if project else None,
            email={"subject": subject, "heading": run.automation.name, "body": text, "button": plan.data["button"]}
            if plan.data["by_email"]
            else None,
        )
    return {"params": {"names": [person_name(person) for person in plan.people]}}


class Tell(Action):
    key = "tell"

    def plan(self, data, run):
        people = find(data["people"], run.about, run.record, run.ctx)
        if not people:
            raise Skip("no_people")
        if run.records is not None:
            return self.plan_list(data, run, people)
        plan = Plan()
        can_open = who_can_open(people, run.about, run.record, run.slug)
        plan.people = [person for person in people if person.id in can_open]
        if left := [person_name(person) for person in people if person.id not in can_open]:
            if not plan.people:
                raise Skip("cannot_open", names=left)
            plan.note("cannot_open", names=left)
        if run.is_about_money:
            self.leave_out_without_money(plan, run)
        filled = [(person, *run.fill(data["text"], reader=person)) for person in plan.people]
        plan.people = [person for person, text, _ in filled if text.strip()]
        if not plan.people:
            raise Skip("nothing_to_say")
        plan.messages = [self.message(person, text, left_out) for person, text, left_out in filled if text.strip()]
        if empty := [person_name(person) for person, text, _ in filled if not text.strip()]:
            plan.note("nothing_to_say_to", names=empty)
        url = run.about.url(run.record, run.slug) if run.record else f"/{run.slug}/"
        plan.data = {"url": url, "by_email": data.get("by_email"), "button": "Open it"}
        return plan

    def leave_out_without_money(self, plan, run):
        with_money = who_sees_money([person.id for person in plan.people], run.slug)
        left = [person_name(person) for person in plan.people if person.id not in with_money]
        plan.people = [person for person in plan.people if person.id in with_money]
        if not plan.people:
            raise Skip("no_money", names=left)
        if left:
            plan.note("no_money", names=left)

    def plan_list(self, data, run, people):
        """One message about the whole list. Everyone reads only the lines they can open."""
        plan = Plan()
        for person in people:
            ids = {record.pk for record in run.records}
            open_ids = set(run.about.rows(person, run.slug).filter(pk__in=ids).values_list("pk", flat=True))
            lines = [f"- {run.about.name(record)}" for record in run.records if record.pk in open_ids]
            if not lines:
                plan.note("cannot_open", names=[person_name(person)])
                continue
            # The list goes at the end, unless the text says where
            has_place = "{list}" in data["text"]
            text, left_out = run.fill(
                data["text"], extra={"list": "\n".join(lines), "count": str(len(lines))}, reader=person
            )
            plan.people.append(person)
            plan.messages.append(
                self.message(person, text if has_place else "\n".join([text, *lines]).strip(), left_out)
            )
        if not plan.people:
            raise Skip("cannot_open", names=[name for note in plan.notes for name in note["params"]["names"]])
        plan.data = {"url": f"/{run.slug}/", "by_email": data.get("by_email"), "button": "Open Libertino"}
        return plan

    def message(self, person, text, left_out):
        first_line = text.strip().split("\n")[0]
        subject = first_line if len(first_line) <= 80 else f"{first_line[:79]}…"
        return {"to": person_name(person), "subject": subject, "text": text, "left_out": left_out}

    def do(self, plan, run):
        return tell_everyone(run, "message", plan, lambda text: {"text": text, "rule": run.automation.name})


class AskUpdate(Action):
    """Asks whoever leads the project how it's going."""

    key = "ask_update"

    def plan(self, data, run):
        project = run.about.project(run.record)
        people = find([{"role": "lead"}], run.about, run.record, run.ctx)
        if not people:
            raise Skip("no_lead", project=project.name)
        if not who_can_open(people, run.about, run.record, run.slug):
            raise Skip("cannot_open", names=[person_name(person) for person in people])
        text = f"How is {project.name} going? Write a short update, so everyone knows."
        return Plan(
            people=people,
            messages=[
                {
                    "to": person_name(people[0]),
                    "subject": f"How is {project.name} going?",
                    "text": text,
                    "left_out": [],
                }
            ],
            data={
                "url": f"/{run.slug}/projects/{project.id}/overview/",
                "by_email": True,
                "button": "Write an update",
                "project": project.name,
            },
        )

    def do(self, plan, run):
        params = {"project": plan.data["project"], "rule": run.automation.name}
        return tell_everyone(run, "ask_update", plan, lambda text: params)
