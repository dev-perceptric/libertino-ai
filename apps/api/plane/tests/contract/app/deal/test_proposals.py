# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Writing proposals and sending them."""

from unittest import mock

import pytest
from django.db import IntegrityError, transaction

from plane.bgtasks.deletion_task import soft_delete_related_objects
from plane.db.models import ProposalAnswer, ProposalRecipient, RecordActivity
from plane.utils.activity import record_activity

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LINE = {"name": "Design", "quantity": "40", "price": "100"}


def refused(make):
    with pytest.raises(IntegrityError), transaction.atomic():
        make()


class TestRecords:
    @pytest.mark.parametrize("state", ["draft", "sent"])
    def test_one_draft_and_one_sent_version_per_deal(self, admin, bakery, propose, version_of, state):
        deal, other = propose(admin, bakery), propose(admin, bakery)
        version_of(deal, 1, state="declined")
        version_of(deal, 2, state="declined")
        version_of(deal, 3, state=state)
        version_of(other, 1, state=state)
        refused(lambda: version_of(deal, 4, state=state))
        refused(lambda: version_of(deal, 2, state="replaced"))

    def test_an_answer_is_unique(self, admin, bakery, propose, version_of):
        proposal = version_of(propose(admin, bakery), 1, state="accepted")
        ProposalAnswer.objects.create(proposal=proposal, answer="accepted", name="Cleo Park")
        refused(lambda: ProposalAnswer.objects.create(proposal=proposal, answer="declined", name="Ben Ode"))

    def test_nobody_gets_it_twice(self, admin, bakery, propose, version_of, make_contact):
        proposal, cleo = version_of(propose(admin, bakery), 1), make_contact(bakery, "Cleo Park")
        ProposalRecipient.objects.create(proposal=proposal, contact=cleo, name=cleo.name, email=cleo.email)
        refused(lambda: ProposalRecipient.objects.create(proposal=proposal, contact=cleo, name="", email="x@x.test"))

    def test_a_draft_publishes_no_events(
        self, admin, bakery, propose, version_of, django_capture_on_commit_callbacks
    ):
        draft = version_of(propose(admin, bakery), 1)
        sent = version_of(propose(admin, bakery), 1, state="sent", number="PRO-0001")
        with mock.patch("plane.utils.activity.publish_event.delay") as published:
            with django_capture_on_commit_callbacks(execute=True):
                record_activity(draft, "created", actor=admin.user)
                record_activity(sent, "sent", actor=admin.user)
        assert [call.args[0]["record_id"] for call in published.call_args_list] == [str(sent.id)]
        assert set(RecordActivity.objects.filter(record_type="proposal").values_list("record_id", flat=True)) == {
            *(draft.id, sent.id)
        }
        assert sent.webhook_data() == {
            **{"deal_id": str(sent.deal_id), "number": "PRO-0001"},
            **{"version": 1, "state": "sent"},
        }

    def test_deleting_a_contact_keeps_their_name(self, admin, bakery, propose, version_of, make_contact):
        proposal, cleo = version_of(propose(admin, bakery), 1, state="accepted"), make_contact(bakery, "Cleo Park")
        kept = {"contact": cleo, "name": "Cleo Park", "email": cleo.email}
        recipient = ProposalRecipient.objects.create(proposal=proposal, **kept)
        answer = ProposalAnswer.objects.create(proposal=proposal, answer="accepted", **kept)
        cleo.delete()
        soft_delete_related_objects("db", "clientcontact", cleo.id)
        for row in (recipient, answer):
            row.refresh_from_db()
            assert (row.contact_id, row.name, row.deleted_at) == (None, "Cleo Park", None)
