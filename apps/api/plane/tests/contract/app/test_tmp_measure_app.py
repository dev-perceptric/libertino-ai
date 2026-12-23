# ruff: noqa
import time
from datetime import date
from unittest import mock
import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from plane.db.models import *
from plane.tests.contract.app.project_template_fixtures import ws, riverside, make_project, make_person, client_for
from plane.utils import project_template_build as b
from plane.utils.project_templates import *
from plane.utils.project_template_build import build_project
@pytest.mark.django_db
def test_measure(ws, riverside):
    todo = State.objects.get(project=riverside.project, name="Todo")
    text = "<p>" + "Some words about the work. " * 40 + "</p>"
    Issue.objects.bulk_create([Issue(project=riverside.project, workspace=ws, name=f"i{n}", state=todo, description_html=text, sequence_id=100+n) for n in range(990)])
    items = list(Issue.objects.filter(project=riverside.project, name__startswith="i"))
    IssueAssignee.objects.bulk_create([IssueAssignee(issue=i, assignee=riverside.maya, project=riverside.project, workspace=ws) for i in items])
    t = time.monotonic()
    with CaptureQueriesContext(connection, ) as q:
        content = collect_content(riverside.project, parts=PARTS, start=date(2027,1,4), roles=Roles.keeping([riverside.maya.id]))
    print("\ncollect", len(content["work_items"]), round(time.monotonic()-t, 2), "s", len(q), "queries")
    t = time.monotonic()
    describe_project(riverside.project)
    print("describe", round(time.monotonic()-t, 2))
    job = {"id": "7a4e3f0c-52f4-4c1f-a1cc-2f3a5d1c0001", "workspace_id": str(ws.id), "user_id": str(ws.owner.id), "name": "New one", "start": date(2035,1,1), "moves_weekends": True, "client_id": None, "team": {}, "template_id": None, "project_id": str(riverside.project.id), "content": content, "roles": {"r1": str(riverside.maya.id)}}
    with mock.patch.object(b, "announce_project"), mock.patch.object(b, "copy_files"), CaptureQueriesContext(connection) as q:
        t = time.monotonic()
        build_project(job, lambda d: None)
    print("build", round(time.monotonic()-t, 2), "s", len(q), "queries")
