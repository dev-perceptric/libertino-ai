# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import os
import logging
from datetime import timedelta

# Third party imports
from celery import Celery
from pythonjsonlogger.json import JsonFormatter
from celery.signals import after_setup_logger, after_setup_task_logger
from celery.schedules import crontab, schedule

# Module imports
from plane.settings.redis import redis_instance

# Set the default Django settings module for the 'celery' program.
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "plane.settings.production")

ri = redis_instance()


# Configurable metrics push interval (in minutes)
# Default: 360 (6 hours), set to 5 for development/testing
def _get_metrics_push_interval_minutes() -> int:
    raw = os.environ.get("METRICS_PUSH_INTERVAL_MINUTES", "360")
    try:
        value = int(raw)
        # Cap at 10,000,000 minutes to prevent timedelta(minutes=...) OverflowError
        # on arbitrarily large inputs while still allowing multi-year intervals.
        return value if 0 < value <= 10_000_000 else 360
    except (ValueError, OverflowError):
        return 360


METRICS_PUSH_INTERVAL_MINUTES = _get_metrics_push_interval_minutes()

app = Celery("plane")

# Using a string here means the worker will not have to
# pickle the object when using Windows.
app.config_from_object("django.conf:settings", namespace="CELERY")

app.conf.beat_schedule = {
    # Intra day recurring jobs
    "check-every-five-minutes-to-send-email-notifications": {
        "task": "plane.bgtasks.email_notification_task.stack_email_notification",
        "schedule": crontab(minute="*/5"),  # Every 5 minutes
    },
    "check-every-five-minutes-to-unsnooze-intake-issues": {
        "task": "plane.bgtasks.issue_automation_task.unsnooze_expired_intake_issues",
        "schedule": crontab(minute="*/5"),  # Every 5 minutes
    },
    "check-every-fifteen-minutes-to-send-reports": {
        "task": "plane.bgtasks.report_task.send_due_reports",
        "schedule": crontab(minute="*/15"),  # Every 15 minutes
    },
    "push-instance-metrics": {
        "task": "plane.license.bgtasks.telemetry_metrics.push_instance_metrics",
        "schedule": schedule(run_every=timedelta(minutes=METRICS_PUSH_INTERVAL_MINUTES)),
    },
    # Occurs once every day
    "check-every-day-to-delete-hard-delete": {
        "task": "plane.bgtasks.deletion_task.hard_delete",
        "schedule": crontab(hour=0, minute=0),  # UTC 00:00
    },
    "check-every-day-to-archive-and-close": {
        "task": "plane.bgtasks.issue_automation_task.archive_and_close_old_issues",
        "schedule": crontab(hour=1, minute=0),  # UTC 01:00
    },
    "check-every-day-to-delete_exporter_history": {
        "task": "plane.bgtasks.exporter_expired_task.delete_old_s3_link",
        "schedule": crontab(hour=1, minute=30),  # UTC 01:30
    },
    "check-every-day-to-delete-old-report-exports": {
        "task": "plane.bgtasks.report_task.delete_old_exports",
        "schedule": crontab(hour=1, minute=45),  # UTC 01:45
    },
    "check-every-day-to-delete-old-invoice-exports": {
        "task": "plane.bgtasks.invoice_export_task.delete_old_invoice_exports",
        "schedule": crontab(hour=1, minute=50),  # UTC 01:50
    },
    "check-every-day-to-delete-file-asset": {
        "task": "plane.bgtasks.file_asset_task.delete_unuploaded_file_asset",
        "schedule": crontab(hour=2, minute=0),  # UTC 02:00
    },
    "check-every-day-to-delete-api-logs": {
        "task": "plane.bgtasks.cleanup_task.delete_api_logs",
        "schedule": crontab(hour=2, minute=30),  # UTC 02:30
    },
    "check-every-day-to-delete-email-notification-logs": {
        "task": "plane.bgtasks.cleanup_task.delete_email_notification_logs",
        "schedule": crontab(hour=2, minute=45),  # UTC 02:45
    },
    "check-every-day-to-delete-page-versions": {
        "task": "plane.bgtasks.cleanup_task.delete_page_versions",
        "schedule": crontab(hour=3, minute=0),  # UTC 03:00
    },
    "check-every-day-to-delete-issue-description-versions": {
        "task": "plane.bgtasks.cleanup_task.delete_issue_description_versions",
        "schedule": crontab(hour=3, minute=15),  # UTC 03:15
    },
    "check-every-day-to-delete-webhook-logs": {
        "task": "plane.bgtasks.cleanup_task.delete_webhook_logs",
        "schedule": crontab(hour=3, minute=30),  # UTC 03:30
    },
    "check-every-day-to-delete-exporter-history": {
        "task": "plane.bgtasks.exporter_expired_task.delete_old_s3_link",
        "schedule": crontab(hour=3, minute=45),  # UTC 03:45
    },
    "check-every-day-to-fill-in-holidays": {
        "task": "plane.bgtasks.holidays_task.fill_holidays",
        "schedule": crontab(hour=0, minute=20),  # UTC 00:20
    },
    "check-every-day-to-remind-admins-of-approvals": {
        "task": "plane.bgtasks.approvals_task.remind_admins",
        "schedule": crontab(hour=6, minute=0),  # UTC 06:00
    },
    "check-every-hour-to-make-repeating-work": {
        "task": "plane.bgtasks.repeating_work_task.make_repeating_work",
        "schedule": crontab(minute=5),  # Every hour, because each project has its own midnight
    },
    "check-every-five-minutes-for-rules-that-are-due": {
        "task": "plane.bgtasks.automations_task.tick",
        "schedule": crontab(minute="*/5"),
    },
    "check-every-day-to-clean-up-rules": {
        "task": "plane.bgtasks.automations_task.clean_up",
        "schedule": crontab(hour=3, minute=50),  # UTC 03:50
    },
    "clear-old-ai-suggestions": {
        "task": "plane.bgtasks.ai_task.clear_old_suggestions",
        "schedule": crontab(hour=4, minute=0),  # UTC 04:00
    },
    "check-every-five-minutes-to-tell-people-about-their-plan": {
        "task": "plane.bgtasks.planning_task.tell_people_about_their_plan",
        "schedule": crontab(minute="*/5"),
    },
    "check-every-day-to-open-the-year-of-time-off": {
        "task": "plane.bgtasks.time_off_task.open_all_years",
        "schedule": crontab(hour=0, minute=40),  # UTC 00:40
    },
    "check-every-fifteen-minutes-to-open-and-close-months": {
        "task": "plane.bgtasks.budget_task.run_retainers",
        "schedule": crontab(minute="*/15"),  # Midnight is on the quarter hour in every timezone
    },
    "check-every-fifteen-minutes-to-remind-people-of-their-time": {
        "task": "plane.bgtasks.time_task.remind_about_time",
        "schedule": crontab(minute="*/15"),  # Every workspace has its own nine o'clock
    },
    "check-every-hour-to-remind-of-next-steps": {
        "task": "plane.bgtasks.deal_task.remind_of_steps",
        "schedule": crontab(minute=0),  # Every hour, because morning is at another hour in each timezone
    },
    "check-every-hour-to-send-planned-invoices": {
        "task": "plane.bgtasks.invoice_task.send_scheduled_invoices",
        "schedule": crontab(minute=5),  # Every hour, because each workspace has its own morning
    },
    "check-every-ten-minutes-for-invoices-on-their-way": {
        "task": "plane.bgtasks.invoice_task.finish_deliveries",
        "schedule": crontab(minute="*/10"),
    },
    "check-every-hour-to-make-reports-for-clients": {
        "task": "plane.bgtasks.client_report_task.make_drafts_of_the_month",
        "schedule": crontab(minute=20),  # Every hour, because each workspace has its own morning
    },
    "check-every-fifteen-minutes-for-online-payments": {
        "task": "plane.bgtasks.stripe_task.look_after_payments",
        "schedule": crontab(minute="*/15"),
    },
    "check-every-fifteen-minutes-for-planned-invoices": {
        "task": "plane.bgtasks.planned_invoices_task.make_planned_invoices",
        "schedule": crontab(minute="*/15"),  # Every workspace has its own six o'clock
    },
    "check-every-fifteen-minutes-to-remind-clients-of-invoices": {
        "task": "plane.bgtasks.reminders_task.send_reminders",
        "schedule": crontab(minute="*/15"),  # Every client has their own nine o'clock
    },
}


# Setup logging
@after_setup_logger.connect
def setup_loggers(logger, *args, **kwargs):
    formatter = JsonFormatter('"%(levelname)s %(asctime)s %(module)s %(name)s %(message)s')
    handler = logging.StreamHandler()
    handler.setFormatter(fmt=formatter)
    logger.addHandler(handler)


@after_setup_task_logger.connect
def setup_task_loggers(logger, *args, **kwargs):
    formatter = JsonFormatter('"%(levelname)s %(asctime)s %(module)s %(name)s %(message)s')
    handler = logging.StreamHandler()
    handler.setFormatter(fmt=formatter)
    logger.addHandler(handler)


# Load task modules from all registered Django app configs.
app.autodiscover_tasks()

app.conf.beat_scheduler = "django_celery_beat.schedulers.DatabaseScheduler"
