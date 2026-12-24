import pytest, traceback
from plane.app.views.base import BaseAPIView
from plane.db.models import WorkItemService
from plane.tests.contract.app.reach.test_restore import bring_back, budget  # noqa

pytestmark = [pytest.mark.django_db]


def test_why(admin, budget, item, worked, spent, web, monkeypatch):
    def h(self, exc):
        traceback.print_exception(exc)
        raise exc

    design, prints = budget["lines"]
    worked(design["id"], 3, admin)
    spent(budget, 40, prints["id"], billed=50)
    admin.ok("delete", f"budgets/{budget['id']}/")
    monkeypatch.setattr(BaseAPIView, "handle_exception", h)
    bring_back(admin, "budget", budget["id"])
