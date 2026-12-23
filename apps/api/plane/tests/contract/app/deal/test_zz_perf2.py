import time
from uuid import uuid4

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import Deal, RecordActivity

pytestmark = [pytest.mark.django_db]


def test_it(ws, admin, mia, make_deal):
    page = make_deal(mia)
    deal = Deal.objects.get(pk=page["id"])
    now = timezone.now()
    for chunk in range(20):
        RecordActivity.objects.bulk_create(
            RecordActivity(workspace=ws, record_type="work_item", record_id=uuid4(), event_id=uuid4(), verb="updated",
                           field="name", old_value="a", new_value="b", source="app", created_at=now)
            for _ in range(10000)
        )
    RecordActivity.objects.bulk_create(
        RecordActivity(workspace=ws, record_type="deal", record_id=deal.id, event_id=uuid4(), verb="updated",
                       field="name", old_value="a", new_value="b", source="app", created_at=now)
        for _ in range(3000)
    )
    with connection.cursor() as cursor:
        cursor.execute("ANALYZE")
    out = []
    for who in (admin, mia):
        for path in (f"deals/{deal.id}/timeline/", f"clients/{deal.client_id}/timeline/"):
            who.call("get", path)
            with CaptureQueriesContext(connection) as seen:
                start = time.perf_counter()
                answer = who.call("get", path)
                took = time.perf_counter() - start
            out.append(f"{path[:10]} {answer.status_code} total {answer.data['total']} {took:.3f}s, queries {[q['time'] for q in seen.captured_queries]}")
    raise AssertionError("\n" + "\n".join(out))
