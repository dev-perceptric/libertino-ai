# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.
import json
from unittest.mock import patch

import pytest
from django.utils import timezone

from plane.db.models import ClientContact, ClientWorkItem, FileAsset, Expense, Timer
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.factories import UserFactory

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def show(title, data):
    print(f"\n### {title}\n{json.dumps(data, default=str, indent=1)}")


def test_examples(admin, web, bakery, item, make_item, costs, spent, worked, person):
    lines = [{"name": "Design", "quantity": "40", "price": "100"}, {"name": "Photos", "billing": "cost", "price": "800"}]
    budget = admin.make_budget(lines, project_id=str(web.id), client_sees="money")
    base = f"budgets/{budget['id']}/"
    design, photos = (line["id"] for line in budget["lines"])
    other = admin.make_budget(lines, project_id=str(web.id), name="Shop")
    marco = person(name="Marco", projects=[web])
    show("POST person-costs/", admin.ok("post", "person-costs/", {"person_id": str(admin.user.id), "amount": "50"}))
    costs(marco, 45, starts_on="2026-07-01")
    show("GET person-costs/", admin.ok("get", "person-costs/"))
    show("PATCH person-costs/settings/", admin.ok("patch", "person-costs/settings/", {"people_see_own": True}))
    show("GET person-costs/ as Marco", marco.ok("get", "person-costs/"))
    worked(design, 10, admin)
    data = {"date": "2026-12-10", "text": "Photo shoot", "vendor": "Pixel Shop", "payer": "client", "amount": "121",
            "tax": "21", "markup": "20", "budget_id": budget["id"], "service_id": photos, "show_client": True}
    expense = admin.ok("post", "expenses/", data)
    show("POST expenses/", expense)
    show("GET expenses/", admin.ok("get", "expenses/"))
    loose = marco.ok("post", "expenses/", {"date": "2026-12-11", "text": "Train", "payer": "us", "amount": "30", "client_id": str(bakery.id)})
    show("POST expenses/ as Marco, without a budget", loose)
    show("POST expenses/place/", admin.ok("post", "expenses/place/", {"expense_ids": [loose["id"], design], "budget_id": budget["id"]}))
    with patch("plane.app.views.budget.receipt.S3Storage") as storage, patch("plane.app.views.budget.receipt.get_asset_object_metadata"):
        storage.return_value.generate_presigned_post.return_value = {"url": "https://files.example", "fields": {}}
        path = f"expenses/{expense['id']}/receipt/"
        started = admin.ok("post", path, {"name": "receipt.pdf", "type": "application/pdf", "size": 100})
        show("POST expenses/<id>/receipt/", started)
        admin.ok("patch", path, {"asset_id": started["asset_id"]})
    show("GET budgets/<id>/", admin.budget(budget))
    show("GET budgets/<id>/profit/", admin.ok("get", f"{base}profit/"))
    show("GET budgets/?with_profit=true (one row)", admin.ok("get", "budgets/?with_profit=true")["budgets"][-1])
    show("POST lines/<id>/move/ preview", admin.ok("post", f"{base}lines/{design}/move/", {"budget_id": other["id"], "preview": True}))
    answer = admin.ok("put", f"projects/{web.id}/issues/{item.id}/hours/", {"planned_minutes": 8 * HOUR})
    show("PUT issues/<id>/hours/", answer)
    show("GET issues/?with_hours=true&group_by=priority: hours", admin.ok("get", f"projects/{web.id}/issues/?with_hours=true&group_by=priority")["hours"])
    timer = Timer.objects.create(user=marco.user, running_since=timezone.now(), workspace=item.workspace, project=web, issue=item)
    admin.ok("put", f"projects/{web.id}/issues/{item.id}/line/", {"service_id": design})
    show("GET budgets/<id>/finish/", admin.ok("get", f"{base}finish/"))
    show("POST budgets/<id>/finish/ 400", admin.call("post", f"{base}finish/", {}).data)
    show("POST budgets/finish/", admin.ok("post", "budgets/finish/", {"ids": [budget["id"], other["id"]]}))
    user = UserFactory(first_name="Cleo")
    now = timezone.now()
    ClientContact.objects.create(company=bakery, email=user.email, user=user, invited_at=now, joined_at=now, handles_invoices=True)
    cleo = Person(user, base="/api/portal/northside")
    page = cleo.ok("get", base)
    show("portal budgets/<id>/", page)
