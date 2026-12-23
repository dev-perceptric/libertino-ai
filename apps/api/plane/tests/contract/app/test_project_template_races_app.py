# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""People using templates at the same moment, each with a database connection of their own."""

from datetime import date
from threading import Barrier, Thread
from unittest import mock

import pytest
from django.db import connection

from plane.bgtasks import project_template_task
from plane.bgtasks.project_template_task import build_project_task
from plane.db.models import Project, ProjectTemplate, State
from plane.tests.contract.app.project_template_fixtures import ws
from plane.utils import project_template_build
from plane.utils.project_template_jobs import job_state, start_build
from plane.utils.project_template_starters import add_starters, starter_content
from plane.utils.project_template_store import change_template

pytestmark = [pytest.mark.contract, pytest.mark.django_db(transaction=True)]


def together(*calls):
    start = Barrier(len(calls))

    def run(call):
        try:
            start.wait()
            call()
        finally:
            connection.close()

    threads = [Thread(target=run, args=(call,)) for call in calls]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()


@pytest.fixture
def builds(ws):
    """Queues a build per name, runs them together and gives their states."""

    def builds(*names, times=1):
        with (
            mock.patch.object(build_project_task, "delay"),
            mock.patch.multiple(project_template_build, copy_files=mock.DEFAULT, announce_project=mock.DEFAULT),
            mock.patch.object(project_template_task, "log_exception"),
        ):
            jobs = [
                start_build(
                    content=starter_content("website", "en"), workspace=ws, user=ws.owner, name=name,
                    start=date(2035, 1, 1),
                )
                for name in names
            ]  # fmt: skip
            runs = [lambda job=job: build_project_task(str(ws.id), str(ws.owner.id), job) for job in jobs * times]
            together(*runs)
        return [job_state(job, workspace=ws, user=ws.owner) for job in jobs]

    return builds


def test_one_name_for_two_projects(builds):
    states = builds("Lakeside", "Lakeside")
    assert sorted(state["state"] for state in states) == ["done", "failed"]
    failed = next(state for state in states if state["state"] == "failed")
    assert failed["error"] == "There's already a project called Lakeside. Pick another name."
    project = Project.objects.get(name="Lakeside")
    assert set(State.objects.values_list("project_id", flat=True)) == {project.id}


def test_one_key_for_two_projects(builds):
    states = builds("Lakeside shop", "Lakeside blog")
    assert [state["state"] for state in states] == ["done", "done"]
    assert set(Project.objects.values_list("identifier", flat=True)) == {"LAKES", "LAKES2"}


def test_one_job_for_two_workers(builds):
    (state,) = builds("Lakeside", times=2)
    assert state["state"] == "done" and Project.objects.count() == 1


def test_two_first_looks_at_the_list(ws):
    together(*[lambda: add_starters(ws)] * 3)
    assert ProjectTemplate.objects.filter(workspace=ws).count() == 3


def test_two_people_rename_different_roles(ws):
    template = ProjectTemplate.objects.create(workspace=ws, starter="website")

    def rename(role, name):
        data = {"roles": [{"id": role, "name": name}]}
        return lambda: change_template(template, data, actor=ws.owner, language="en")

    together(rename("r1", "Boss"), rename("r2", "Artist"))
    template.refresh_from_db()
    assert [role["name"] for role in template.content["roles"]] == ["Boss", "Artist", "Developer", "Copywriter"]
