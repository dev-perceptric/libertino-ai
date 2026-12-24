# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Starting a build and following it. A project gets built in the background, all at once or not at all.

A build's state sits in the cache for an hour. Two claims there decide who wins when things happen at the same
moment: ``run`` goes to the one worker that builds, and ``end`` to whoever says first how it ended. That way a
project somebody read had failed never turns up later.
"""

# Python imports
import re
from time import time as now
from uuid import uuid4

# Django imports
from django.core.cache import cache

# Module imports
from plane.db.models import ClientCompany, Project, WorkspaceMember
from plane.utils.project_templates import TemplateError

KEEP = 60 * 60
# Seconds without news before a build counts as failed
PATIENCE = {"waiting": 600, "working": 120}
BROKEN = "Something went wrong on our side. Try again in a moment."
# Parts of the content that become records, and count for the progress
RECORDS = ("states", "labels", "modules", "work_items", "relations", "pages", "views", "repeating_work")


class JobStopped(Exception):
    """The build was called off while it ran."""


class BuildJob:
    def __init__(self, workspace_id, user_id, job_id):
        self.id = str(job_id)
        self.key = f"project-build:{workspace_id}:{user_id}:{job_id}"

    def queue(self, details, total):
        cache.set(f"{self.key}:details", details, KEEP)
        self.write("waiting", done=0, total=total, error=None, field=None)

    def read(self):
        return cache.get(self.key)

    def write(self, state, **fields):
        cache.set(self.key, {**(self.read() or {}), **fields, "state": state, "at": now()}, KEEP)

    def claim(self):
        """What to build, or None if another worker has it or it's too late."""
        if not cache.add(f"{self.key}:run", now(), KEEP) or cache.get(f"{self.key}:end"):
            return None
        details = cache.get(f"{self.key}:details")
        if details:
            self.write("working")
        return details

    def progress(self, done):
        if cache.get(f"{self.key}:end"):
            raise JobStopped
        self.write("working", done=done)

    def end(self, state):
        return cache.add(f"{self.key}:end", (state, now()), KEEP)

    def finish(self):
        """The last thing before the commit. After this nobody can call it off."""
        if not self.end("done"):
            raise JobStopped

    def fail(self, error, field=None):
        """``field`` is the answer that was wrong, if it was one."""
        # The build may have claimed its end and then failed to commit
        cache.set(f"{self.key}:end", ("failed", now()), KEEP)
        self.write("failed", error=error, field=field)

    def is_stuck(self, row):
        """Whether this waited too long. Saying so also calls the build off."""
        if row["state"] not in PATIENCE or now() - row["at"] <= PATIENCE[row["state"]]:
            return False
        if self.end("failed"):
            return True
        state, since = cache.get(f"{self.key}:end") or ("failed", 0)
        # It's saving right now, unless that was long ago
        return state == "failed" or now() - since > PATIENCE["working"]


def job_state(job_id, *, workspace, user):
    """How a build is going, for the person who started it. None if there's no such build."""
    job = BuildJob(workspace.id, user.id, job_id)
    row = job.read()
    # Built is built, whatever the cache says
    if Project.objects.filter(pk=job_id, workspace=workspace, created_by=user).exists():
        total = row["total"] if row else 0
        return _answer(job, state="done", done=total, total=total, project_id=job.id)
    if row is None:
        return None
    if job.is_stuck(row):
        job.fail(BROKEN)
        row = job.read()
    return _answer(
        job, state=row["state"], done=row["done"], total=row["total"], error=row["error"], field=row["field"]
    )


def _answer(job, *, state, done, total, project_id=None, error=None, field=None):
    return {
        "id": job.id,
        "state": state,
        "done": done,
        "total": total,
        "project_id": project_id,
        "error": error,
        "field": field,
    }


def start_build(*, workspace, user, **details):
    """Check everything, then build in the background. Answers the job's id, which is also the new project's."""
    # The task imports the build, which imports this package's rules
    from plane.bgtasks.project_template_task import build_project_task

    job = make_job(workspace=workspace, user=user, **details)
    build_project_task.delay(str(workspace.id), str(user.id), job.id)
    return job.id


def make_job(
    *,
    content,
    workspace,
    user,
    name,
    start,
    moves_weekends=True,
    roles=None,
    client_id=None,
    template_id=None,
    project_id=None,
    team=None,
) -> BuildJob:
    """Check everything and note what to build. The caller queues the task that does it.

    ``roles`` says who fills each role: {role id: user id or None}. ``team`` brings people along with a project
    role: {user id: role}. ``template_id`` or ``project_id`` is where the images come from, and the caller has made
    sure this person may use it. The caller also decides who may link a client.
    """
    job = BuildJob(workspace.id, user.id, uuid4())
    client = ClientCompany.objects.get(pk=client_id, workspace=workspace) if client_id else None
    details = {
        "id": job.id,
        "workspace_id": str(workspace.id),
        "user_id": str(user.id),
        "name": clean_name(name, workspace),
        "start": start,
        "moves_weekends": moves_weekends,
        "roles": _clean_people({row["id"]: (roles or {}).get(row["id"]) for row in content["roles"]}, workspace),
        "client_id": str(client.id) if client else None,
        "template_id": str(template_id) if template_id else None,
        "project_id": str(project_id) if project_id else None,
        "team": {str(user_id): role for user_id, role in (team or {}).items()},
        "content": content,
    }
    # The project itself counts too
    total = 1 + sum(len(content[part]) for part in RECORDS) + sum(len(rows) for rows in content["parts"].values())
    job.queue(details, total)
    return job


def clean_name(name, workspace):
    name = str(name or "").strip()
    if not name:
        raise TemplateError("Give the project a name.", field="name")
    if len(name) > 255:
        raise TemplateError("Keep the name under 255 characters.", field="name")
    if re.search(r"[\r\n]", name) or re.match(Project.FORBIDDEN_IDENTIFIER_CHARS_PATTERN, name):
        raise TemplateError("Project names can't have characters like & or %. Try it without them.", field="name")
    if Project.objects.filter(workspace=workspace, name=name).exists():
        raise name_taken(name)
    return name


def name_taken(name):
    return TemplateError(f"There's already a project called {name}. Pick another name.", field="name")


def _clean_people(roles, workspace):
    roles = {role: str(user_id) if user_id else None for role, user_id in roles.items()}
    picked = {user_id for user_id in roles.values() if user_id}
    members = WorkspaceMember.objects.filter(
        workspace=workspace, member_id__in=picked, role__gte=15, is_active=True
    ).values_list("member_id", flat=True)
    if {str(user_id) for user_id in members} != picked:
        raise TemplateError("Someone you picked isn't on the team anymore. Pick another person.", field="roles")
    return roles
