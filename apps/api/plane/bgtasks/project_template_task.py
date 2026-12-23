# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Building projects from templates, copying their files, and telling people about them."""

# Python imports
import json
import logging
from collections import Counter

# Django imports
from django.conf import settings
from django.db import transaction
from django.utils import timezone

# Third party imports
from celery import shared_task

# Module imports
from plane.bgtasks.issue_activities_task import issue_activity
from plane.bgtasks.page_transaction_task import page_transaction
from plane.bgtasks.webhook_task import model_activity
from plane.db.models import FileAsset, Issue, IssueAssignee, IssueSubscriber, Page, Project, User
from plane.settings.storage import S3Storage
from plane.utils.client_portal import person_name
from plane.utils.exception_logger import log_exception
from plane.utils.notify import notify
from plane.utils.project_template_jobs import BROKEN, BuildJob, JobStopped
from plane.utils.project_templates import TemplateError

logger = logging.getLogger("plane.worker")

# Seconds before copying a file is tried again
WAITS = (10, 60, 300)


@shared_task
def build_project_task(workspace_id, user_id, job_id):
    # The build queues the tasks below
    from plane.utils.project_template_build import build_project

    job = BuildJob(workspace_id, user_id, job_id)
    details = job.claim()
    if details is None:
        return
    try:
        with transaction.atomic():
            build_project(details, job.progress)
            job.finish()
    except JobStopped:
        logger.warning("The build of project %s was called off", job_id)
    except TemplateError as error:
        job.fail(str(error), error.payload.get("field"))
    except Exception as error:
        log_exception(error)
        job.fail(BROKEN)
    else:
        job.write("done", done=job.read()["total"])


def _copy_file(storage, old_key, new_key):
    try:
        return storage.copy_object(old_key, new_key) is not None
    except Exception as error:
        log_exception(error)
        return False


@shared_task(bind=True, max_retries=len(WAITS))
def copy_files(self, files):
    """Copy the objects of rows that were just made: [(old key, new key, id of the new row)].

    A file somebody uploaded a moment ago may not be there yet, so what's missing is tried again.
    """
    storage, missing = S3Storage(), []
    for old_key, new_key, asset_id in files:
        if _copy_file(storage, old_key, new_key):
            FileAsset.objects.filter(pk=asset_id).update(is_uploaded=True)
        else:
            missing.append((old_key, new_key, asset_id))
    if not missing:
        return
    if self.request.retries < len(WAITS):
        raise self.retry(args=[missing], countdown=WAITS[self.request.retries])
    # The nightly clean-up takes their rows away
    logger.error("Couldn't copy %s files: %s", len(missing), [asset_id for _, _, asset_id in missing])


@shared_task
def announce_project(project_id, actor_id, source):
    """History, webhooks and messages for a project that was made in one go. Nobody hears about each work item."""
    project = Project.objects.select_related("workspace").filter(pk=project_id).first()
    if project is None:
        return
    slug, origin, epoch = (
        project.workspace.slug,
        settings.WEB_URL or settings.APP_BASE_URL,
        int(timezone.now().timestamp()),
    )

    def tell_webhooks(model_name, record_id, data):
        model_activity.delay(
            model_name=model_name,
            model_id=str(record_id),
            requested_data=data,
            current_instance=None,
            actor_id=actor_id,
            slug=slug,
            origin=origin,
        )

    tell_webhooks("project", project.id, {"name": project.name, "identifier": project.identifier})
    assigned = list(IssueAssignee.objects.filter(project=project).values_list("issue_id", "assignee_id"))
    IssueSubscriber.objects.bulk_create(
        [
            IssueSubscriber(issue_id=issue_id, subscriber_id=person, project=project, workspace_id=project.workspace_id)
            for issue_id, person in assigned
        ],
        batch_size=500,
        ignore_conflicts=True,
    )
    for issue_id, name in Issue.objects.filter(project=project).order_by("sequence_id").values_list("id", "name"):
        issue_activity.delay(
            type="issue.activity.created",
            requested_data=json.dumps({"name": name, "_source": source}),
            current_instance=None,
            issue_id=str(issue_id),
            actor_id=actor_id,
            project_id=project_id,
            epoch=epoch,
            notification=False,
            origin=origin,
        )
        tell_webhooks("issue", issue_id, {"name": name})
    for page in Page.objects.filter(project_pages__project=project).only("id", "description_html"):
        page_transaction.delay(
            new_description_html=page.description_html, old_description_html=None, page_id=str(page.id)
        )
    _tell_people(project, actor_id, Counter(person for _, person in assigned))


def _tell_people(project, actor_id, work):
    """One message each, however much work they got."""
    people = User.objects.in_bulk({*work, actor_id})
    actor = next(person for person in people.values() if str(person.id) == actor_id)
    for person_id, count in work.items():
        if person_id == actor.id:
            continue
        items = "1 work item" if count == 1 else f"{count} work items"
        notify(
            [people[person_id]],
            workspace=project.workspace,
            module="projects",
            record=project,
            text_key="project_templates.notify.added",
            params={"project": project.name, "count": count},
            url=f"/{project.workspace.slug}/projects/{project.id}/issues",
            actor=actor,
            project_id=project.id,
            email={
                "subject": f"You have work in {project.name}",
                "heading": f"You have work in {project.name}",
                "body": f"{person_name(actor)} set up this project and gave you {items}.",
                "button": "Open the project",
            },
        )
