# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reminders: the plans, which one a client has, and those of one invoice."""

# Python imports
from datetime import timedelta
from zoneinfo import available_timezones

# Django imports
from django.db import transaction
from django.db.models import Count, Q

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, checked, refuse
from plane.app.views.budget.base import amount_text
from plane.bgtasks.invoice_task import NOT_SENT
from plane.db.models import (
    ClientCompany,
    Invoice,
    InvoiceReminder,
    InvoiceState,
    ReminderPlan,
    ReminderState,
    RemindersPaused,
)
from plane.utils.activity import Change, record_activity
from plane.utils.billing import billing_settings, invoice_contacts
from plane.utils.invoice_sending import _due, check_message
from plane.utils.invoices import InvoiceConflict, InvoiceRefusal, follow_one
from plane.utils.payments import check_takes_money, money_lock, rebalance
from plane.utils.reminders import (
    MailIsDown,
    default_plan,
    fill_in,
    plan_of,
    planned_days,
    reasons,
    send_now,
    send_waiting,
    skip_reminder,
    stop_reminders,
    without_link,
)

MANAGE = "change reminders"
MOST_STEPS = 8


def _day_in_words(days) -> str:
    if not days:
        return "on the due date"
    count = f"{abs(days)} day" + ("s" if abs(days) > 1 else "")
    return f"{count} {'after' if days > 0 else 'before'} the due date"


class TextSerializer(serializers.Serializer):
    subject = serializers.CharField(max_length=200)
    text = serializers.CharField(max_length=5000)


class StepSerializer(TextSerializer):
    # From the due date
    days = serializers.IntegerField(min_value=-30, max_value=120)


class PlanSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    is_default = serializers.BooleanField(required=False)
    asks_first = serializers.BooleanField(required=False)
    steps = StepSerializer(
        many=True,
        allow_empty=False,
        max_length=MOST_STEPS,
        error_messages={
            "max_length": f"Have up to {MOST_STEPS} reminders.",
            "empty": "Add a reminder. A client who shouldn't get any has a switch for that.",
        },
    )

    def validate_steps(self, steps):
        seen = set()
        for step in steps:
            if step["days"] in seen:
                raise serializers.ValidationError(
                    f"Two reminders are {_day_in_words(step['days'])}. Change one of them."
                )
            seen.add(step["days"])
        return [dict(step) for step in sorted(steps, key=lambda step: step["days"])]


class ReminderBaseView(BillingBaseView):
    def handle_exception(self, exc):
        if isinstance(exc, MailIsDown):
            return Response({"error": NOT_SENT}, status=status.HTTP_502_BAD_GATEWAY)
        return super().handle_exception(exc)

    def check_texts(self, texts, field):
        """Bank details are on the invoice, and never in an email."""
        bank = billing_settings(self.workspace).bank
        for text in texts:
            try:
                check_message(text, bank)
            except InvoiceRefusal as refusal:
                refuse(refusal.detail["error"], field=field)


class PlansBaseView(ReminderBaseView):
    def plans(self, status_code=status.HTTP_200_OK):
        default_plan(self.workspace.id)
        plans = ReminderPlan.readable_by(self.request.user, self.workspace.slug).order_by("created_at")
        clients = ClientCompany.objects.filter(workspace=self.workspace, archived_at__isnull=True, gets_reminders=True)
        counts = dict(clients.order_by().values_list("reminder_plan").annotate(Count("id")))
        return Response(
            {
                "plans": [
                    {
                        "id": str(plan.id),
                        "name": plan.name,
                        "is_default": plan.is_default,
                        "asks_first": plan.asks_first,
                        "clients": counts.get(plan.id, 0) + (counts.get(None, 0) if plan.is_default else 0),
                        "steps": plan.steps,
                    }
                    for plan in plans
                ]
            },
            status=status_code,
        )

    def held_plans(self):
        """All of them, so there's always one default. Call it inside a transaction."""
        default_plan(self.workspace.id)
        plans = ReminderPlan.objects.filter(workspace=self.workspace).order_by("id")
        return {plan.id: plan for plan in plans.select_for_update(no_key=True)}

    def save(self, plan, data, plans):
        for step in data.get("steps", ()):
            self.check_texts([step["subject"], step["text"]], "steps")
        if data.get("is_default") is False and plan.is_default:
            refuse("Make another plan the default, and this one stops being it.", field="is_default")
        if data.get("is_default"):
            for other in plans.values():
                if other.is_default and other.id != plan.id:
                    other.is_default = False
                    other.save(update_fields=["is_default", "updated_at"])
        for name, value in data.items():
            setattr(plan, name, value)
        plan.save()


class ReminderPlansEndpoint(PlansBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        self.check_sees_some()
        return self.plans()

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        self.check_sees_all(MANAGE)
        data = checked(PlanSerializer, request.data)
        with transaction.atomic():
            self.save(ReminderPlan(workspace=self.workspace), data, self.held_plans())
        return self.plans(status.HTTP_201_CREATED)


class ReminderPlanEndpoint(PlansBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, plan_id):
        self.check_sees_all(MANAGE)
        with transaction.atomic():
            plans = self.held_plans()
            plan = self.found(plans, plan_id)
            self.save(plan, checked(PlanSerializer, request.data, partial=True), plans)
        return self.plans()

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, plan_id):
        """Its clients go back to the default."""
        self.check_sees_all(MANAGE)
        with transaction.atomic():
            # Whoever gives a client this plan holds it too
            plan = self.found(self.held_plans(), plan_id)
            if plan.is_default:
                refuse("This is the plan everyone starts with. Make another one the default first.")
            ClientCompany.objects.filter(reminder_plan=plan).update(reminder_plan=None)
            ReminderPlan.objects.filter(pk=plan.pk).delete()
        return self.plans()

    @staticmethod
    def found(plans, plan_id):
        if plan_id not in plans:
            raise ReminderPlan.DoesNotExist
        return plans[plan_id]


class ClientSerializer(serializers.Serializer):
    # None: the default
    plan_id = serializers.UUIDField(allow_null=True, required=False)
    gets_reminders = serializers.BooleanField(required=False)
    # Empty: the one of the workspace
    timezone = serializers.CharField(max_length=64, allow_blank=True, required=False)

    def validate_timezone(self, name):
        if name and name not in available_timezones():
            raise serializers.ValidationError("Pick a timezone from the list.")
        return name


class ClientRemindersEndpoint(ReminderBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, company_id):
        self.check_sees_some()
        return self.settings_of(self.get_client(company_id))

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, company_id):
        self.check_sees_all(MANAGE)
        self.get_client(company_id)
        data = checked(ClientSerializer, request.data)
        with transaction.atomic():
            if data.get("plan_id"):
                # Before the client, the way deleting a plan does it
                plans = ReminderPlan.objects.select_for_update(no_key=True).filter(workspace=self.workspace)
                data["plan_id"] = plans.get(pk=data["plan_id"]).id
            client = self.get_client(company_id, for_update=True)
            if client.gets_reminders and data.get("gets_reminders") is False:
                stop_reminders(client)
            if "plan_id" in data:
                client.reminder_plan_id = data.pop("plan_id")
            for name, value in data.items():
                setattr(client, name, value)
            client.save(update_fields=["reminder_plan", "gets_reminders", "timezone", "updated_at", "updated_by"])
        return self.settings_of(client)

    def settings_of(self, client):
        return Response(
            {
                "plan_id": str(client.reminder_plan_id) if client.reminder_plan_id else None,
                "gets_reminders": client.gets_reminders,
                "timezone": client.timezone,
                "default_timezone": self.workspace.timezone,
            }
        )


class DatesSerializer(serializers.Serializer):
    date = serializers.DateField(required=False)
    due_date = serializers.DateField(required=False)


class ActionSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=["pause", "resume", "send_now"])


class ReminderActionSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=["skip", "send"])


class InvoiceRemindersBaseView(ReminderBaseView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        # Not found for who can't open it, before anything else is said
        self.check_sees_some()
        self.invoice = self.get_invoice(kwargs["invoice_id"])

    def reminders(self):
        invoice = self.get_invoice(self.invoice.id)
        client = invoice.client
        emails = invoice_contacts(client).order_by("created_at").values_list("email", flat=True)
        rows = self.sent_rows(invoice) if invoice.sent_at else self.draft_rows(invoice)
        sent = [row["on"] for row in rows if row["state"] == ReminderState.SENT]
        return Response(
            {
                "paused": invoice.reminders_paused,
                "gets_reminders": client.gets_reminders,
                "last_sent": max(sent, default=None),
                "addresses": list(dict.fromkeys(emails)),
                # What to start from when someone sends one by hand
                "now": self.text_for_now(invoice) if invoice.sent_at and not invoice.is_credit else None,
                "reminders": rows,
            }
        )

    def sent_rows(self, invoice):
        left = None if invoice.is_credit else reasons([invoice])[invoice.id][1]
        # By hand ones have no number of days, so the day decides
        rows = sorted(invoice.reminders.all(), key=lambda row: (row.on, row.created_at))
        return [self.row_data(row, invoice, left) for row in rows]

    def row_data(self, row, invoice, left):
        # What went out stays as it was. The others read as they would now
        texts = {name: getattr(row, name) for name in ("subject", "text")}
        if row.state != ReminderState.SENT:
            texts = {name: fill_in(text, invoice, left) for name, text in texts.items()}
        else:
            texts["text"] = without_link(texts["text"])
        return {
            "id": str(row.id) if row.created_at else None,
            "days": row.days,
            "on": row.on.isoformat(),
            "state": row.state,
            "reason": row.reason,
            **texts,
            "amount": None if row.amount is None else amount_text(row.amount, invoice.currency),
            "sent_at": row.sent_at.isoformat() if row.sent_at else None,
        }

    def draft_rows(self, invoice):
        """What would be planned if it went out with these dates. Nothing is stored."""
        client = invoice.client
        if invoice.is_credit or not client.gets_reminders:
            return []
        dates = checked(DatesSerializer, self.request.query_params)
        sent_on = dates.get("date") or invoice.send_on or invoice.date or self.today
        invoice.due_date = (
            dates.get("due_date") or invoice.due_date or _due(client, billing_settings(self.workspace), sent_on)
        )
        plan, total = plan_of(client), follow_one(invoice).total
        steps = {step["days"]: step for step in plan.steps}
        days = planned_days(
            plan, sent_on=max(sent_on, self.today), due_on=invoice.due_date, workspace_id=self.workspace.id
        )
        rows = [
            InvoiceReminder(days=step, on=on, subject=steps[step]["subject"], text=steps[step]["text"])
            for step, on in days
        ]
        return [self.row_data(row, invoice, total) for row in rows]

    def text_for_now(self, invoice):
        """The text of the step they would've had by now, or of the first one. Filled in when it goes, so the amount
        is right at that moment."""
        steps = sorted(plan_of(invoice.client).steps, key=lambda step: step["days"])
        passed = [step for step in steps if invoice.due_date + timedelta(days=step["days"]) <= self.today]
        step = passed[-1] if passed else steps[0]
        return {"subject": step["subject"], "text": step["text"]}


class InvoiceRemindersEndpoint(InvoiceRemindersBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, invoice_id):
        return self.reminders()

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        self.check_sees_all(MANAGE)
        check_takes_money(self.invoice)
        action = checked(ActionSerializer, request.data)["action"]
        if action == "send_now":
            data = checked(TextSerializer, request.data)
            self.check_texts([data["subject"], data["text"]], "text")
            send_now(self.invoice, data["subject"], data["text"], by=request.user)
        else:
            self.pause(action == "pause")
        return self.reminders()

    def pause(self, is_paused):
        with money_lock(self.invoice.client_id):
            invoice = Invoice.objects.select_related("workspace", "client").get(pk=self.invoice.pk)
            before = invoice.reminders_paused
            if not is_paused and before in (RemindersPaused.REFUND, RemindersPaused.DISPUTE):
                texts = {
                    RemindersPaused.REFUND: "Say what the refund was for first. Then reminders go on.",
                    RemindersPaused.DISPUTE: "Their bank asked for money back. Reminders go on once that's settled.",
                }
                raise InvoiceConflict("paused", texts[before])
            invoice.reminders_paused = RemindersPaused.PERSON if is_paused else ""
            if invoice.reminders_paused == before:
                return
            invoice.save(update_fields=["reminders_paused", "updated_at"])
            changes = [Change("reminders_paused", before or None, invoice.reminders_paused or None)]
            record_activity(invoice, "updated", actor=self.request.user, changes=changes)
            if not is_paused:
                # A question that came up meanwhile still pauses them
                rebalance(invoice)


class InvoiceReminderEndpoint(InvoiceRemindersBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id, reminder_id):
        self.check_sees_all(MANAGE)
        act = {"skip": skip_reminder, "send": send_waiting}
        act[checked(ReminderActionSerializer, request.data)["action"]](self.invoice, reminder_id, by=request.user)
        return self.reminders()


class WaitingRemindersEndpoint(ReminderBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """Those that wait for someone to look at them, without what was paid or paused since."""
        self.check_sees_some()
        rows = InvoiceReminder.objects.filter(
            Q(invoice__state=InvoiceState.SENT) | Q(invoice__state=InvoiceState.PARTLY_PAID),
            **{"workspace": self.workspace, "state": ReminderState.WAITING, "invoice__in": self.invoices()},
        )
        rows = list(rows.select_related("invoice__client").order_by("on", "created_at"))
        found = reasons([row.invoice for row in rows])
        rows = [row for row in rows if not found[row.invoice_id][0]]
        return Response(
            {
                "results": [
                    {
                        "id": str(row.id),
                        "invoice_id": str(row.invoice_id),
                        "number": row.invoice.number,
                        "client_name": row.invoice.client.name,
                        "left": amount_text(found[row.invoice_id][1], row.invoice.currency),
                        "currency": row.invoice.currency,
                        "days": row.days,
                        "subject": fill_in(row.subject, row.invoice, found[row.invoice_id][1]),
                        "text": fill_in(row.text, row.invoice, found[row.invoice_id][1]),
                    }
                    for row in rows
                ],
                "total": len(rows),
            }
        )
