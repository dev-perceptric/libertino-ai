import pytest
from django.core import mail
from plane.bgtasks import proposal_task
from plane.db.models import ProposalRecipient
from plane.tests.contract.app.deal.test_proposal_sending import *  # noqa
from plane.tests.contract.app.deal.test_proposal_sending import TestAtTheSameMoment as T


@pytest.mark.django_db(transaction=True)
@pytest.mark.usefixtures("pdf", "eager")
def test_debug(mia, draft, press, cleo, until, monkeypatch):
    seen = []
    real = proposal_task._deliver

    def spy(task, recipients, proposal):
        rows = list(recipients)
        seen.append([str(r) for r in rows] + [proposal.state, ProposalRecipient.objects.count()])
        real(task, rows, proposal)
        seen.append([r.emailed_at for r in ProposalRecipient.objects.all()])

    monkeypatch.setattr(proposal_task, "_deliver", spy)
    try:
        T().test_two_people_press_send(mia, draft, press, cleo, until)
    finally:
        print("SEEN", seen, len(mail.outbox))
