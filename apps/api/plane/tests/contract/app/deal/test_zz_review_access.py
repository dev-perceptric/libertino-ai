"""Throwaway: access and privacy review of proposals."""

from datetime import timedelta

import pytest
from django.core import mail
from django.utils import timezone

from plane.db.models import DealMember, Proposal, ProposalAnswer, WorkspaceMember
from plane.tests.contract.app.deal.conftest import LinkReader
from plane.tests.contract.app.deal.test_proposal_answers import code_in, said
from plane.tests.contract.app.deal.test_proposals import url

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager", "calm")]


def test_owner_without_money_gets_the_pdf(ws, mia, cleo, deal, sent, link, django_capture_on_commit_callbacks):
    proposal = sent(deal, [cleo])
    WorkspaceMember.objects.filter(workspace=ws, member=mia.user).update(money_access="none")
    assert mia.call("get", f"proposals/{proposal.id}/").status_code == 404
    mail.outbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        assert link(proposal, cleo.user).call("post", "answer/", said()).status_code == 200
    got = [m for m in mail.outbox if mia.user.email in m.to]
    print("MAILS", [(m.to, m.subject, [a[0] for a in m.attachments]) for m in mail.outbox])
    if got and got[0].attachments:
        print("HAS PRICE", b"10000.00" in bytes(got[0].attachments[0][1]))
    assert not got


def test_corrected_address(mia, admin, riverside, make_contact, deal, sent, link, django_capture_on_commit_callbacks):
    wrong = make_contact(riverside, "Rita Moss", email="rita@wrong-company.test")
    proposal = sent(deal, [wrong])
    answer = mia.call("patch", f"contacts/{wrong.id}/", {"email": "rita@riverside.test"})
    print("CHANGE", answer.status_code, answer.data)
    again = mia.call("post", url(proposal, "recipients"), {"contact_id": str(wrong.id)})
    print("ADD AGAIN", again.status_code, again.data if again.status_code != 200 else "")
    # Even a new link goes to the old address
    mia.ok("post", url(proposal, "link"))
    Proposal.objects.filter(pk=proposal.pk).update(sent_at=timezone.now() - timedelta(days=2))
    proposal.refresh_from_db()
    mail.outbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        mia.ok("post", url(proposal, "remind"))
    print("REMINDER TO", [m.to for m in mail.outbox], proposal.link_token in mail.outbox[0].body)
    reader = link(proposal)
    right = reader.call("post", "code/", {"email": "rita@riverside.test"})
    print("RIGHT", right.status_code, right.data)
    old = reader.call("post", "code/", {"email": "rita@wrong-company.test"})
    assert old.status_code == 204
    code = code_in(mail.outbox[-1])
    with django_capture_on_commit_callbacks(execute=True):
        done = reader.call(
            "post",
            "answer/",
            {**said(name="Rita Moss", signature="Rita Moss"), "email": "rita@wrong-company.test", "code": code},
        )
    print("ANSWER", done.status_code, done.data.get("state"))
    print("AFTER", [(m.to, m.subject, len(m.attachments)) for m in mail.outbox])
    assert ProposalAnswer.objects.count() == 0


def test_someone_added_reads_all_contacts(ws, person, cleo, ben, ada, deal, sent):
    proposal = sent(deal, [cleo])
    zoe = person(money="own", name="Zoe")
    DealMember.objects.create(deal=deal, user=zoe.user)
    seen = [row["email"] for row in zoe.ok("get", "contacts/")["results"]]
    page = zoe.ok("get", f"proposals/{proposal.id}/")
    print("CONTACTS", seen, page["can_edit"], [row["email"] for row in page["contacts"]], page["link"])
    print("DEAL", [e for e in ("ben@riverside.test", "ada@riverside.test") if e in str(zoe.ok("get", f"deals/{deal.id}/"))])
    assert not page["contacts"]


def test_portal_of_others(ws, cleo, ben, ada, dana, deal, sent, make_contact, riverside):
    from rest_framework.test import APIClient

    from plane.tests.factories import UserFactory

    proposal = sent(deal, [cleo])
    base = f"/api/portal/northside/proposals/{proposal.id}/"
    uninvited = UserFactory(email="una@riverside.test", is_email_verified=True)
    una = make_contact(riverside, "Una Ray", email="una@riverside.test")
    rows = {}
    for name, user in {"dana": dana.user, "ben": ben.user, "una": uninvited, "ada": ada.user, "cleo": cleo.user}.items():
        client = APIClient()
        client.force_authenticate(user=user)
        rows[name] = [
            client.get(base).status_code,
            client.get(f"{base}pdf/").status_code,
            client.get("/api/portal/northside/proposals/").data.get("total"),
            client.post(f"{base}ask-again/", {}, format="json").status_code,
            client.post(f"{base}answer/", said("declined", note="x"), format="json").status_code
            if name != "cleo"
            else None,
        ]
    print("PORTAL", rows)
    assert una.invited_at is None
    for name in ("dana", "ben", "una"):
        assert rows[name][:2] == [404, 404]
    assert rows["ada"][4] == 403
    assert LinkReader(proposal.link_token, slug="southside").call("get").status_code == 404
