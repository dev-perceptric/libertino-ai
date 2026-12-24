"""Counts the queries of every address, with one and with many. Throwaway."""
import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Proposal
from plane.tests.contract.app.deal.test_proposal_answers import said
from plane.tests.contract.app.budget.test_portal_budget import Client
from plane.tests.contract.app.deal.test_proposals import url
from plane.tests.deals import FIXED, HOURS, offer
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager", "calm")]


def test_counts(ws, mia, riverside, sent, cleo, ada, deal, link):
    turn_on(ws, "clients")
    first = sent(deal, [cleo])

    def count(name, act):
        act()
        with CaptureQueriesContext(connection) as queries:
            answer = act()
        assert answer.status_code < 300, answer.data
        slow = sorted(((float(q["time"]), q["sql"][:160]) for q in queries), reverse=True)[:1]
        print(name, len(queries), len(answer.content), slow)

    portal = Client(cleo.user)

    def all_of_them(newest):
        count("versions", lambda: mia.call("get", f"deals/{deal.id}/proposals/"))
        count("of client", lambda: mia.call("get", f"clients/{riverside.id}/proposals/"))
        count("one", lambda: mia.call("get", url(newest)))
        count("link", lambda: link(first).call("get"))
        count("link opened", lambda: link(first).call("post", "opened/"))
        count("portal list", lambda: portal.call("get", "proposals/"))
        count("portal one", lambda: portal.call("get", f"proposals/{newest.id}/"))
        count("portal shell", lambda: portal.call("get", ""))

    all_of_them(first)
    for _ in range(4):
        sent(offer(FIXED, HOURS, client=riverside, owner=mia.user), [cleo, ada])
    newest = first
    for _ in range(4):
        newest = sent(deal, [cleo, ada])
    print("--- many")
    all_of_them(newest)
    Proposal.objects.filter(pk=newest.pk).update(state="sent")
    with CaptureQueriesContext(connection) as queries:
        assert link(newest, cleo.user).call("post", "answer/", said(version=5)).status_code == 200
    print("answer", len(queries))
