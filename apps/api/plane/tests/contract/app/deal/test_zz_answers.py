"""Writes real answers to files, for the report. Throwaway."""
import json
from datetime import timedelta

import pytest

from plane.db.models import TaxRate
from plane.tests.contract.app.budget.test_portal_budget import Client
from plane.tests.contract.app.deal.test_proposal_answers import said
from plane.tests.contract.app.deal.test_proposals import url
from plane.utils.budget_periods import today_in
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager", "calm")]
OUT = "/tmp/claude-0/s/539268541680/scratchpad/swarm/scratch/sales-b/answers/"


def keep(name, answer):
    with open(f"{OUT}{name}.json", "w") as file:
        file.write(f"{answer.status_code}\n{json.dumps(json.loads(answer.content or b'null'), ensure_ascii=False)}\n")
    return answer


def test_answers(ws, admin, mia, riverside, sent, cleo, ben, deal, link, django_capture_on_commit_callbacks):
    turn_on(ws, "clients")
    riverside.tax_rate = TaxRate.objects.create(workspace=ws, name="VAT", percent="21")
    riverside.save()
    draft = keep("draft", mia.call("post", f"deals/{deal.id}/proposals/")).data
    data = {"revision": 9, "title": "x"}
    keep("changed", mia.call("patch", url(draft), data))
    mia.ok("delete", url(draft))
    proposal = sent(deal, [cleo])
    keep("versions", mia.call("get", f"deals/{deal.id}/proposals/"))
    keep("of_client", mia.call("get", f"clients/{riverside.id}/proposals/"))
    keep("sent", mia.call("get", url(proposal)))
    keep("remind", mia.call("post", url(proposal, "remind")))
    keep("win_refused", mia.call("post", f"deals/{deal.id}/win/", {"start": None}))
    keep("link", link(proposal).call("get"))
    keep("code_needed", link(proposal).call("post", "answer/", {**said(), "email": cleo.email}))
    keep("wrong_address", link(proposal).call("post", "code/", {"email": ben.email}))
    portal = Client(cleo.user)
    keep("portal_list", portal.call("get", "proposals/"))
    with django_capture_on_commit_callbacks(execute=True):
        keep("answered", link(proposal, cleo.user).call("post", "answer/", said()))
    keep("answered_again", link(proposal, cleo.user).call("post", "answer/", said()))
    answer = keep("won", mia.call("get", url(proposal))).data["answer"]
    assert answer["has_signed_copy"]
    keep("timeline", mia.call("get", f"deals/{deal.id}/timeline/"))
    keep("history", mia.call("get", f"activity/proposal/{proposal.id}/"))
    assert today_in(ws) + timedelta(days=30) == proposal.valid_until
