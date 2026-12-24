# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What happens to deals without anybody waiting for it."""

# Python imports
import logging

# Django imports
from django.db import transaction
from django.db.models import Exists, OuterRef
from django.utils import timezone

# Third party imports
from celery import shared_task
from crum import impersonate

# Module imports
from plane.db.models import Deal, DealStep, StageKind, User, Workspace
from plane.utils.deal_rules import DealError, forget_start
from plane.utils.deal_steps import remind
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on
from plane.utils.money import Money
from plane.utils.project_template_jobs import BROKEN, BuildJob, JobStopped
from plane.utils.project_templates import TemplateError

logger = logging.getLogger("plane.worker")


@shared_task
def remind_of_steps():
    """Runs every hour, because morning comes at another hour in each timezone."""
    now = timezone.now()
    waiting = DealStep.objects.filter(
        deal__workspace=OuterRef("pk"), done_at__isnull=True, reminded_at__isnull=True, due_on__isnull=False
    )
    for workspace in Workspace.objects.filter(Exists(waiting)):
        try:
            if module_on(workspace.slug, "sales"):
                remind(workspace, now)
        except Exception as error:
            log_exception(error)


@shared_task
def start_work_task(deal_id, user_id, job_id, answers, options):
    """Build the project of a deal from a template, win the deal and start the work. All of it, or nothing.

    ``answers`` are ``StartAnswers`` as text, and ``options`` are those of ``win_deal``.
    """
    # The build queues tasks of this package
    from plane.utils import deals
    from plane.utils.deal_start import StartAnswers, as_deal_error, start_work
    from plane.utils.project_template_build import build_project

    deal = Deal.objects.select_related("workspace").get(pk=deal_id)
    user, workspace = User.objects.get(pk=user_id), deal.workspace
    job = BuildJob(workspace.id, user_id, job_id)
    details = job.claim()
    if details is None:
        return
    try:
        # Saving a record notes who's signed in, and in the background nobody is
        with impersonate(user), transaction.atomic():
            # Before the build, which changes the client. Everyone holds these in the same order
            deal = deals.locked_deal(workspace.slug, deal_id)
            if not Money(user, workspace.slug).changes_deal(deal):
                raise DealError("This deal isn't yours to start anymore.")
            if str(deal.client_id) != details["client_id"]:
                raise DealError("This deal changed in the meantime. Check it and try again.")
            if deal.stage.kind == StageKind.OPEN:
                deals.win_deal(deal, by=user, **options)
            start_work(
                deal,
                by=user,
                answers=StartAnswers.from_text(answers),
                build=lambda: build_project(details, job.progress),
            )
            job.finish()
    except JobStopped:
        logger.warning("The start of deal %s was called off", deal_id)
    except TemplateError as error:
        error = as_deal_error(error)
        job.fail(str(error), error.payload.get("field"))
    except DealError as error:
        job.fail(str(error), error.payload.get("field"))
    except Exception as error:
        log_exception(error)
        job.fail(BROKEN)
    else:
        job.write("done", done=job.read()["total"])
    forget_start(deal_id, job_id)
