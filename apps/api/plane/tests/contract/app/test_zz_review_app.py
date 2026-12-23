import pytest
from plane.tests.contract.app.report_fixtures import *  # noqa
def d(source, columns, groups=(), **more):
    return {"source": source, "date": "date", "period": {"key": "this_month"}, "filters": [], "groups": list(groups), "columns": columns, "chart": {"kind": "table"}, **more}

@pytest.mark.django_db
def test_member(admin, member, omar, web):
    r = member.post(REPORTS, {"name": "Mine", "definition": d("hours", ["minutes"], ["project"])}, format="json").json()
    s = {"every": "week", "weekday": 0, "time": "09:00", "people": [str(omar.id)], "emails": ["books@office.test"], "format": "csv"}
    u = f"{REPORTS}{r['id']}/schedule/"
    x = admin.put(u, {**s, "confirms_outside": True, "version": r["version"]}, format="json"); print(x.status_code)
    x = member.put(u, {**s, "time": "10:00"}, format="json"); print("MEMBER", x.status_code, x.json())
    x = member.put(u, {**s, "emails": [], "time": "10:00"}, format="json"); print("MEMBER none", x.status_code)
