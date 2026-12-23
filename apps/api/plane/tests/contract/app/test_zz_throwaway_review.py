# ruff: noqa
import time
from datetime import timedelta, date
from unittest import mock
import pytest
from django.utils import timezone
from plane.db.models import *
from plane.db.models import BulkChange, Issue, Project, Timer, IssueActivity, ClientWorkItem, FileAsset
from plane.tests.northside import *
from plane.tests.northside import BASE, add_item, share, add_file, state_of, add_comment
pytestmark = [pytest.mark.contract, pytest.mark.django_db]
def bulk(c, cap, **d):
    with cap(execute=True): return c.post(f"{BASE}/bulk-changes/", d, format="json")
def undo(c, cap, r):
    with cap(execute=True): return c.post(f"{BASE}/bulk-changes/{r.data['change']['id']}/undo/")

def test_copy_edited(admin, ws, web, brand, django_capture_on_commit_callbacks):
    cap = django_capture_on_commit_callbacks
    i = add_item(web)
    with mock.patch("plane.utils.bulk_changes.issue_activity"), mock.patch("plane.utils.bulk_changes.model_activity"):
        r = bulk(admin, cap, kind="copy", issue_ids=[str(i.id)], project_id=str(brand.id))
        c = Issue.objects.get(project=brand)
        p = admin.patch(f"{BASE}/projects/{brand.id}/issues/{c.id}/", {"name": "Rewritten", "description_html": "<p>an hour of writing</p>"}, format="json")
        add_file(c, ws.owner)
        sub = add_item(brand, "New sub-item", parent=c)
        u = undo(admin, cap, r)
    print("COPY", p.status_code, u.data["change"]["kept"], u.data["change"]["state"], Issue.objects.filter(pk=c.pk).exists(), Issue.objects.filter(pk=sub.pk).exists(), FileAsset.objects.filter(issue=c).count())

def test_timer(admin, ws, web, item):
    Timer.objects.create(user=ws.owner, workspace=ws, project=web, issue=item) if False else None
    r = admin.post(f"{BASE}/timer/", {"project_id": str(web.id), "issue_id": str(item.id)}, format="json")
    print("TIMER", r.status_code, str(r.data)[:200], Timer.objects.count())
    d = admin.delete(f"{BASE}/projects/{web.id}/")
    print("TIMERDEL", d.status_code, Timer.objects.count())

def test_1000(admin, web, django_capture_on_commit_callbacks):
    items = [add_item(web, f"I{n}") for n in range(1000)]
    with mock.patch("plane.utils.bulk_changes.issue_activity"), mock.patch("plane.utils.bulk_changes.model_activity"):
        t=time.time(); 
        with django_capture_on_commit_callbacks(execute=False) as cbs:
            r = admin.post(f"{BASE}/bulk-changes/", {"kind":"set","issue_ids":[str(i.id) for i in items],"values":{"state_id":str(state_of(web,"completed").id)}}, format="json")
        print("K req", r.status_code, r.data["change"]["state"], round(time.time()-t,2))
        from plane.utils.bulk_changes import run_bulk_change
        t=time.time(); run_bulk_change(r.data["change"]["id"]); c=BulkChange.objects.get(); print("K run", c.state, len(c.results), round(time.time()-t,2))

def test_move_wrong_state_history(admin, web, brand, bakery, django_capture_on_commit_callbacks):
    # member of closed project; access removed: file still open?
    pass
