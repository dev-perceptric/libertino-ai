import json

import pytest

from plane.db.models import Budget

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def test_owner_who_is_not_on_the_project(person, december, web, make_report):
    omar = person(money="own")
    Budget.objects.filter(pk=december.budget["id"]).update(owner=omar.user)
    type(web).objects.filter(pk=web.pk).update(network=0)
    time = omar.call("get", f"budgets/{december.budget['id']}/time/")
    print("TIME", time.status_code, json.dumps(time.data, default=str)[:900])
    asked = omar.call("get", f"reports/questions/longer/records/?column=worked&today={omar.today}")
    print("BEHIND", json.dumps(asked.data, default=str)[:500])
    page = omar.call("get", f"projects/{web.id}/")
    print("PROJECT", page.status_code)
    text = json.dumps(make_report(omar)["content"], default=str)
    print("REPORT", text[:900])
    assert not any(word in text for word in ("Homepage", "Shop page", "Logo", "Launch"))
