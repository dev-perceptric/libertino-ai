import pytest

from plane.db.models import ClientContact, WorkspaceMember
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.reporting.conftest import publish
from plane.tests.factories import UserFactory

pytestmark = [pytest.mark.contract, pytest.mark.django_db]
BASE = "/api/workspaces/northside"


def test_outsiders(ws, admin, person, stranger, web, december, bakery, make_report, live):
    report = make_report()
    publish(admin, report)
    inside = Person(stranger.user, base=BASE)
    nobody = Person(UserFactory(), base=BASE)
    contact = Person(december.cleo.user, base=BASE)
    guest = person(money="all", role=5, projects=[web], name="Gus")
    left = person(money="all", projects=[web], name="Lea")
    WorkspaceMember.objects.filter(member=left.user).update(is_active=False)
    one = f"client-reports/{report['id']}/"
    calls = [
        *(("get", page, None) for page in ("left-to-plan/", "reports/questions/", "dashboards/", "client-reports/")),
        ("get", f"left-to-plan/projects/?ids={web.id}", None),
        ("get", f"left-to-plan/lines/?project={web.id}&user={admin.user.id}", None),
        *(("get", f"reports/questions/{key}/", None) for key in ("budgets", "ready", "owes", "longer", "workload")),
        ("get", "reports/questions/owes/records/?column=amount&currency=USD", None),
        ("post", "reports/questions/owes/csv/", {}),
        ("get", "dashboards/chart/?measure=worth&split=client", None),
        ("post", "dashboards/chart/records/", {"measure": "worth", "split": "client", "key": str(bakery.id)}),
        *((method, one, {}) for method in ("get", "patch", "delete")),
        *(("post", f"{one}{end}/", {}) for end in ("publish", "correct")),
        ("get", f"{one}pdf/", None),
        *((method, f"clients/{bakery.id}/report-settings/", {}) for method in ("get", "put", "patch")),
        ("get", f"activity/client_report/{report['id']}/", None),
    ]
    bad = []
    for name, who in dict(stranger=inside, nobody=nobody, contact=contact, guest=guest, left=left).items():
        for method, page, data in calls:
            code = who.call(method, page, data).status_code
            if code not in (403, 404, 405):
                bad.append((name, method, page, code))
    # Ids from here, asked for in their own workspace
    for method, page, data in calls:
        if any(str(id) in page for id in (report["id"], bakery.id)):
            code = stranger.call(method, page, data).status_code
            if code not in (403, 404, 405):
                bad.append(("other workspace", method, page, code))
    for name, who in dict(stranger=inside, nobody=nobody, guest=guest, left=left).items():
        for end in ("", f"{report['id']}/", f"{report['id']}/pdf/"):
            for more in ("", f"?preview={bakery.id}"):
                code = who.get(f"/api/portal/northside/reports/{end}{more}").status_code
                if code not in (403, 404):
                    bad.append((name, "portal", end + more, code))
    assert contact.get(f"/api/portal/northside/reports/{report['id']}/").status_code == 200
    ClientContact.objects.filter(user=december.cleo.user).update(deleted_at="2026-12-20T10:00:00Z")
    assert contact.get(f"/api/portal/northside/reports/{report['id']}/").status_code in (403, 404)
    assert admin.call("get", one).status_code == 200
    assert not bad, bad
