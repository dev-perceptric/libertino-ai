# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the database itself holds people to, whatever the code does."""

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone

from plane.db.models import ClientContact, ClientStage, DealStage, LostReason, StageKind

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def refused(make):
    with pytest.raises(IntegrityError), transaction.atomic():
        make()


class TestContacts:
    def test_a_contact_knows_its_workspace(self, ws, bakery):
        contact = ClientContact.objects.create(company=bakery, email="cleo@example.com")
        contact.refresh_from_db()
        assert contact.workspace_id == ws.id

    def test_a_contact_without_a_company_cant_be_invited(self, ws):
        contact = ClientContact.objects.create(workspace=ws, email="cleo@example.com")
        refused(lambda: ClientContact.objects.filter(pk=contact.pk).update(invited_at=timezone.now()))
        refused(lambda: ClientContact.objects.filter(pk=contact.pk).update(user=ws.owner))

    def test_one_address_once_without_a_company(self, ws, bakery):
        ClientContact.objects.create(workspace=ws, email="cleo@example.com")
        refused(lambda: ClientContact.objects.create(workspace=ws, email="cleo@example.com"))
        assert ClientContact.objects.create(company=bakery, email="cleo@example.com").pk

    def test_a_client_is_a_client_until_someone_says_otherwise(self, bakery):
        assert bakery.stage == ClientStage.CLIENT


class TestStages:
    @pytest.mark.parametrize("fields", [{"kind": "won"}, {"kind": "lost"}, {"takes_sent": True}])
    def test_one_won_one_lost_and_one_for_proposals(self, ws, fields):
        DealStage.objects.create(workspace=ws, name="First", **fields)
        refused(lambda: DealStage.objects.create(workspace=ws, name="Second", **fields))

    def test_as_many_open_ones_as_you_like(self, ws):
        for name in ("New", "Talking"):
            DealStage.objects.create(workspace=ws, name=name, kind=StageKind.OPEN)
        assert ws.deal_stages.count() == 2

    def test_a_chance_is_a_percentage(self, ws):
        refused(lambda: DealStage.objects.create(workspace=ws, chance=101))

    def test_reasons_belong_to_a_workspace(self, ws):
        LostReason.objects.create(workspace=ws, key="price")
        assert ws.lost_reasons.get().archived_at is None
