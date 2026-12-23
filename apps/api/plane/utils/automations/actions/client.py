# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Messages to clients. They only hear about what was shared with them, and at most five times a day."""

# Python imports
from datetime import datetime, time, timedelta

# Django imports
from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone
from django.template.defaultfilters import linebreaksbr

# Module imports
from plane.bgtasks.client_portal_task import _contact_emails, progress_of
from plane.bgtasks.client_portal_task import _send as send_portal_email
from plane.db.models import AutomationRun, ClientCompany, ClientContact, ClientWorkItem, ReviewRound
from plane.utils.automations.actions.base import Action, Fail, Plan, Skip
from plane.utils.automations.parts.base import full_url
from plane.utils.client_portal import client_items, companies_for_project, person_name
from plane.utils.exception_logger import log_exception

MAX_CLIENT_MESSAGES = 5
# The same as between two reminders someone sends by hand
REMINDER_PAUSE = timedelta(days=1)


def shared_item(issue, run):
    """The work item as its client sees it, or None when it isn't shared."""
    return (
        ClientWorkItem.objects.filter(
            issue=issue, is_shared=True, company__workspace=run.automation.workspace, company__deleted_at__isnull=True
        )
        .select_related("company")
        .first()
    )


def client_people(company):
    """Everyone at the client who can sign in, and those whose invitation is still open."""
    return ClientContact.objects.filter(company=company, invited_at__isnull=False).filter(
        Q(user__isnull=True) | Q(user__is_active=True)
    )


def contact_name(contact):
    return contact.name or person_name(contact.user) or contact.email


def messages_today(company, ctx):
    """How many messages rules already sent this client today, in the workspace's timezone."""
    start = datetime.combine(ctx.today, time.min, ctx.tz)
    runs = AutomationRun.objects.filter(client=company, started_at__gte=start)
    return runs.aggregate(total=Sum("client_messages"))["total"] or 0


def has_client_message(company, ctx):
    return messages_today(company, ctx) < MAX_CLIENT_MESSAGES


@transaction.atomic
def take_client_message(company, run):
    """Take one of the client's messages for today. False when there are none left."""
    # Rules that write at the same moment wait for each other here
    ClientCompany.objects.select_for_update().get(pk=company.pk)
    if not has_client_message(company, run.ctx):
        return False
    run.run.client = company
    run.run.client_messages += 1
    run.run.save(update_fields=["client", "client_messages"])
    return True


def take_progress_email(issue, run):
    """Finishing or closing what a client asked for sends them an email. When a rule does it, it counts as one of its
    messages. False when there are none left: the change stays, and the client sees it in the portal."""
    item = client_items().filter(issue_id=issue.id, is_shared=True, is_request=True).first()
    progress = progress_of(item) if item else ""
    # As ``_email_progress`` decides it
    if not progress or progress == item.last_notified or (progress == "accepted" and item.last_notified):
        return True
    if not _contact_emails(item, exclude_user_id=run.owner.id):
        return True
    if has_client_message(item.company, run.ctx) if run.is_test else take_client_message(item.company, run):
        return True
    ClientWorkItem.objects.filter(pk=item.pk).update(last_notified=progress)
    return False


def knows_record(company, run):
    """Whether this client can know about the record the rule runs for."""
    if run.record is None:
        return False
    if issue := run.about.work_item(run.record):
        item = shared_item(issue, run)
        return item is not None and item.company_id == company.id
    if run.about.key == "project":
        return companies_for_project(run.record.id).filter(pk=company.pk).exists()
    client = run.about.client(run.record, run.ctx)
    return client is not None and client.pk == company.pk


class EmailClient(Action):
    key = "email_client"
    in_transaction = False

    def company(self, run):
        """The one client the record is about."""
        issue = run.about.work_item(run.record)
        if issue:
            item = shared_item(issue, run)
            if item is None:
                raise Skip("not_shared")
            return item.company
        if run.about.key == "project":
            companies = list(companies_for_project(run.record.id)[:2])
            if not companies:
                raise Skip("no_client")
            if len(companies) > 1:
                raise Skip("two_clients")
            return companies[0]
        return run.about.client(run.record, run.ctx)

    def plan(self, data, run):
        company = self.company(run)
        contacts = client_people(company).select_related("user").order_by("created_at")
        if run.about.key == "client_contact":
            contacts = contacts.filter(pk=run.record.pk)
        contacts = list(contacts)
        if not contacts:
            raise Skip("no_contacts", client=company.name)
        plan = Plan(people=contacts, data={"company": company, "paths": []})
        for contact in contacts:
            extra = {"contact": contact_name(contact)}
            path = run.about.client_url(run.record, run.slug)
            if contact.user_id is None:
                # The token lets whoever has it in, so a test leaves it out
                path = f"/portal/{run.slug}/join/{'' if run.is_test else f'?token={contact.token}'}"
                extra["link"] = full_url(path)
            subject, left_out = run.fill(data["subject"], extra=extra, client=True)
            text, also_left_out = run.fill(data["text"], extra=extra, client=True)
            plan.messages.append(
                {
                    "to": contact_name(contact),
                    "subject": " ".join(subject.split()),
                    "text": text,
                    "left_out": list(dict.fromkeys(left_out + also_left_out)),
                }
            )
            plan.data["paths"].append(path)
        # Without the words they can't read, there can be nothing left
        if not all(message["subject"] and message["text"].strip() for message in plan.messages):
            raise Skip("nothing_to_say")
        return plan

    def check(self, plan, run):
        if run.about.key == "review" and not run.record.decision:
            heard = run.record.reminded_at
            if heard and heard > run.ctx.now - REMINDER_PAUSE:
                raise Skip("heard_today")
        if not has_client_message(plan.data["company"], run.ctx):
            raise Skip("client_limit")

    @transaction.atomic
    def take_turn(self, plan, run):
        """Of two rules that write at once, one gets the last message of the day, and one gets to remind."""
        review = run.record if run.about.key == "review" else None
        if review and not review.decision:
            now = timezone.now()
            waiting = ReviewRound.objects.filter(pk=review.pk).filter(
                Q(reminded_at__isnull=True) | Q(reminded_at__lte=now - REMINDER_PAUSE)
            )
            if not waiting.update(reminded_at=now):
                raise Skip("heard_today")
        if not take_client_message(plan.data["company"], run):
            raise Skip("client_limit")

    def do(self, plan, run):
        kept = run.run.steps[run.index]
        if not run.before.get("is_counted"):
            self.take_turn(plan, run)
        kept |= {"is_counted": True, "sent": list(run.before.get("sent", ()))}
        run.run.save(update_fields=["steps"])
        failed = []
        for contact, message, path in zip(plan.people, plan.messages, plan.data["paths"], strict=True):
            if str(contact.id) in kept["sent"]:
                continue
            try:
                send_portal_email(
                    [contact.user.email if contact.user else contact.email],
                    run.automation.workspace,
                    path=path,
                    subject=message["subject"],
                    heading=message["subject"],
                    body=linebreaksbr(message["text"]),
                    button="Open the portal",
                )
            except Exception as error:
                log_exception(error)
                failed.append(message["to"])
                continue
            # Saved one by one: whatever happens next, nobody gets it twice
            kept["sent"].append(str(contact.id))
            run.run.save(update_fields=["steps"])
        if failed:
            raise Fail("email_failed", names=failed)
        return {"params": {"names": [message["to"] for message in plan.messages]}}
