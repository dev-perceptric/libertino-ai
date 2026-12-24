import pytest
from plane.app.views.billing import payment_plan as v
from plane.app.views.budget.base import BudgetBaseView
from plane.tests.contract.app.billing.test_payment_plans import *  # noqa


@pytest.mark.django_db
def test_it(site, monkeypatch):
    def loud(self, exc):
        raise exc
    monkeypatch.setattr(v.PaymentPlanEndpoint, "handle_exception", loud)
    site.admin.call("put", site.path, {"parts": PARTS})
