# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Expenses: what was bought for a client, who pays for it, and who may see it."""

import pytest
from django.db import IntegrityError, transaction

from plane.db.models import Expense

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

PHOTOS = {"name": "Photos", "billing": "cost", "price": "800"}


@pytest.fixture
def budget(admin, web, bakery):
    return admin.make_budget([PHOTOS], project_id=str(web.id))


class TestTheTable:
    def test_what_can_never_be_saved(self, ws, bakery, budget):
        fields = {"workspace": ws, "date": "2026-12-10", "text": "Photos", "currency": "USD", "payer": "us"}
        amounts = {"amount": 100, "net_amount": 100}
        line_id = budget["lines"][0]["id"]
        Expense.objects.create(number="EXP-1", **fields, **amounts)
        for number, wrong in enumerate(
            [
                {**amounts, "service_id": line_id},
                {**amounts, "client": bakery, "budget_id": budget["id"]},
                {"amount": 0, "net_amount": 0},
                {**amounts, "tax": 101},
                {**amounts, "tax": -1},
            ]
        ):
            with pytest.raises(IntegrityError), transaction.atomic():
                Expense.objects.create(number=f"EXP-9{number}", **fields, **wrong)
        with pytest.raises(IntegrityError), transaction.atomic():
            Expense.objects.create(number="EXP-1", **fields, **amounts)
