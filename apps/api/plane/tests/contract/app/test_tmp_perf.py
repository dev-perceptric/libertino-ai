import time
from datetime import date, timedelta
import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from plane.db.models import *
from plane.tests.contract.app.ai_fixtures import AI, comment, make_issue, share
from plane.tests.contract.app.test_ai_access_app import answers
pytest_plugins = ["plane.tests.contract.app.ai_fixtures"]

@pytest.mark.django_db
def test_perf(ai_on, ws, web, admin, model, make_client):
    bakery, cleo = make_client("Bakery", web)
    states = list(State.objects.filter(project=web))
    big = "<p>" + "word " * 2000 + "</p>"
    issues = Issue.objects.bulk_create([Issue(project=web, workspace=ws, name=f"Page {n}", state=states[n % 4], sequence_id=n, description_html=big, target_date=date(2026,12,1)+timedelta(days=n%90), completed_at=timezone.now() if states[n%4].group=="completed" else None) for n in range(3000)])
    ClientWorkItem.objects.bulk_create([ClientWorkItem(project=web, workspace=ws, issue=i, company=bakery) for i in issues[:1000]])
    IssueComment.objects.bulk_create([IssueComment(project=web, workspace=ws, issue=i, actor=ws.owner, comment_html="<p>Hello there</p>") for i in issues])
    IssueActivity.objects.bulk_create([IssueActivity(project=web, workspace=ws, issue=i, actor=ws.owner, field="state", new_value="x") for i in issues for _ in range(3)])
    model.says = answers
    p, c = str(web.id), str(bakery.id)
    connection.cursor().execute("ANALYZE")
    for name, body in [("summary", {"record_type": "project", "record_id": p, "period": "30"}), ("summary", {"record_type": "client", "record_id": c, "period": "30"}),
        ("update-draft", {"project_id": p, "today": "2026-12-22"}), ("update-draft", {"project_id": p, "company_id": c, "today": "2026-12-22"}), ("work-items", {"project_id": p, "notes": "Hello"})]:
        with CaptureQueriesContext(connection, ) as q:
            t = time.time(); r = admin.post(f"{AI}/{name}/", body, format="json"); t = time.time() - t
        assert r.status_code == 200, r.data
        print("PERF", name, "client" if body.get("company_id") or body.get("record_type") == "client" else "project", len(q), "queries", round(t*1000), "ms, slowest", max(float(x["time"]) for x in q.captured_queries))
