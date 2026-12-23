# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The first version of an update: numbers, names and dates come from the project, words from the model."""

from datetime import date, timedelta

import pytest
from django.core import mail
from django.utils import timezone

from plane.db.models import AIAction, Issue, ProjectUpdate, ReviewRound
from plane.tests.contract.app.ai_fixtures import *  # noqa: F403
from plane.tests.contract.app.ai_fixtures import AI, client_of, comment, make_issue, share

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DRAFT = f"{AI}/update-draft/"
TODAY = date(2026, 12, 22)


def finish(issue, day):
    Issue.objects.filter(pk=issue.pk).update(completed_at=day)
    return issue


@pytest.fixture
def draft(admin, web):
    def post(status=200, reader=admin, company=None, project=web, **data):
        data = {
            "project_id": str(project.id),
            "company_id": str(company.id) if company else None,
            "today": TODAY.isoformat(),
            **data,
        }
        response = reader.post(DRAFT, data, format="json")
        assert response.status_code == status, response.data
        return response.json()

    return post


def writes(*sentences, reasons=(), health="on_track", language="en"):
    return {"sentences": list(sentences), "health": health, "reasons": list(reasons), "language": language}


def item_id(data, name):
    return next(row["id"] for row in data["items"] if row["name"] == name)


@pytest.fixture
def busy(web):
    """Three done, one late, one planned."""
    for number in range(3):
        make_issue(web, f"Done {number}", "completed")
    make_issue(web, "Homepage v2", "started", target_date=date(2026, 12, 1))
    make_issue(web, "Newsletter", target_date=date(2027, 1, 4))
    make_issue(web, "Some day", target_date=date(2027, 6, 1))
    make_issue(web, "Never", "cancelled", target_date=date(2026, 12, 1))
    return web


class TestTheText:
    def test_numbers_come_from_the_project(self, ai_on, busy, model, draft):
        model.says = writes("{done_count} work items are done.", "{late_count} is late, {next_count} is next.")
        data = draft()
        assert data["text"] == "3 work items are done. 1 is late, 1 is next."
        assert model.calls[0]["model"] == "strong-1"
        assert model.calls[0]["data"]["numbers"] == {
            "done_count": 3, "late_count": 1, "next_count": 1, "waiting_count": 0,
        }  # fmt: skip

    @pytest.mark.parametrize(
        "bad", ["We're 80% done.", "It costs {price}.", "See www.evil.example", "Item {item_99} is done.", "{", ""]
    )
    def test_what_the_model_made_up_is_dropped(self, ai_on, busy, model, draft, bad):
        model.says = writes(bad, "{done_count} done.")
        assert draft()["text"] == "3 done."

    @pytest.mark.parametrize(
        "language, bad, fine",
        [
            ("en", "Twelve pages are finished and five are late.", "The new pages look good."),
            ("de", "Zwölf Seiten sind fertig.", "Eine neue Seite ist fertig."),
            ("de", "Dreiundzwanzig Seiten sind fertig.", "Wir achten auf die Bilder."),
            ("fr", "Cinq pages sont en retard.", "Une page est prête."),
            ("pl", "Pięć stron jest gotowych.", "Ten projekt idzie dobrze."),
            ("ja", "五件が完了しました。", "一部は完了しました。"),
        ],
    )
    def test_a_number_in_words_is_dropped(self, ai_on, busy, model, draft, language, bad, fine):
        def answer(data):
            late = item_id(data, "Homepage v2")
            return writes(bad, fine, reasons=[{"text": bad, "item": late}], language=language)

        model.says = answer
        data = draft()
        assert data["text"] == fine and data["reasons"] == []

    @pytest.mark.parametrize("answer", [{}, writes("80% done."), writes("Fine.", health="great"), writes(5)])
    def test_nothing_left(self, ai_on, busy, model, draft, answer):
        model.says = answer
        assert draft(503)["code"] == "unusable"

    def test_names_with_digits_and_dates(self, ai_on, busy, model, draft):
        def answer(data):
            late, planned = item_id(data, "Homepage v2"), item_id(data, "Newsletter")
            return writes(f"{{{late}}} is late.", f"{{{planned}}} is due on {{{planned}_date}}.")

        model.says = answer
        assert draft()["text"] == "Homepage v2 is late. Newsletter is due on 4 January 2027."

    @pytest.mark.parametrize(
        "language, text",
        [("de", "4. Januar 2027"), ("pl", "4 stycznia 2027"), ("ua", "4 січня 2027"), ("xx", "4 January 2027")],
    )
    def test_dates_in_the_language_of_the_text(self, ai_on, busy, model, draft, language, text):
        model.says = lambda data: writes(f"{{{item_id(data, 'Newsletter')}_date}}.", language=language)
        assert text in draft()["text"]

    def test_it_sounds_like_earlier_updates(self, ai_on, ws, busy, model, draft):
        for number in range(4):
            update = ProjectUpdate.objects.create(
                project=busy, author=ws.owner, health="on_track", text=f"Hey {number}"
            )
            ProjectUpdate.objects.filter(pk=update.pk).update(created_at=timezone.now() - timedelta(days=9 - number))
        model.says = writes("{done_count} done.")
        draft()
        assert model.calls[0]["data"]["earlier_updates"] == ["Hey 3", "Hey 2", "Hey 1"]

    def test_done_since_the_last_update(self, ai_on, ws, busy, model, draft, make_client):
        now = timezone.now()
        finish(make_issue(busy, "Eight days ago", "completed"), now - timedelta(days=8))
        model.says = writes("{done_count} done.")
        assert draft()["text"] == "3 done."
        update = ProjectUpdate.objects.create(project=busy, author=ws.owner, health="on_track", text="x")
        ProjectUpdate.objects.filter(pk=update.pk).update(created_at=now - timedelta(days=10))
        assert draft()["text"] == "4 done."

    def test_the_health_has_reasons_and_nothing_is_posted(self, ai_on, busy, model, draft):
        def answer(data):
            late = item_id(data, "Homepage v2")
            reasons = [
                {"text": f"{{{late}}} is late.", "item": late},
                {"text": "Bad mood.", "item": "item_99"},
                {"text": "It's 5 days late.", "item": late},
            ]
            return writes("{late_count} late.", reasons=reasons, health="at_risk")

        model.says = answer
        data = draft()
        key = f"WEB-{Issue.objects.get(name='Homepage v2').sequence_id}"
        assert data["health"] == "at_risk"
        assert data["reasons"] == [{"text": "Homepage v2 is late.", "url": f"/northside/browse/{key}/", "label": key}]
        assert not ProjectUpdate.objects.exists() and mail.outbox == []
        action = AIAction.objects.get(pk=data["id"])
        assert (action.feature, action.kind, action.accepted_at) == ("updates", "update_draft", None)

    def test_the_team_hears_about_the_deadline(self, ai_on, busy, model, draft):
        busy.target_date = date(2027, 3, 1)
        busy.save()
        model.says = writes("The deadline is {deadline}.")
        assert draft()["text"] == "The deadline is 1 March 2027."

    def test_a_long_list_is_cut_and_the_count_isnt(self, ai_on, web, model, draft):
        for number in range(20):
            make_issue(web, f"Done {number}", "completed")
        model.says = writes("{done_count} done.")
        assert draft()["text"] == "20 done." and len(model.calls[0]["data"]["items"]) == 15


class TestForAClient:
    def test_it_only_uses_what_they_see(self, ai_on, ws, web, model, draft, make_client):
        (bakery, _), (dental, _) = make_client("Bakery", web, hourly_rate=91), make_client("Dental", web)
        web.target_date = date(2027, 3, 1)
        web.save()
        shown = make_issue(web, "Bread page", "completed")
        comment(shown, ws.owner, "secret margin")
        share(shown, bakery)
        share(make_issue(web, "Hidden page", "completed"), bakery, is_shared=False)
        share(make_issue(web, "Tooth page", "completed"), dental)
        make_issue(web, "Team chore", "completed")
        review = share(make_issue(web, "Logo", "started", target_date=date(2026, 12, 1)), bakery)
        ReviewRound.objects.create(project=web, client_item=review, sent_by=ws.owner)
        for company, text in ((None, "Team only"), (dental, "For Dental"), (bakery, "For Bakery")):
            update = ProjectUpdate.objects.create(
                project=web, author=ws.owner, health="on_track", text=text, company=company
            )
            ProjectUpdate.objects.filter(pk=update.pk).update(created_at=timezone.now() - timedelta(days=2))
        model.says = writes("{done_count} done, {waiting_count} waiting.", "Deadline {deadline}.")
        data = draft(company=bakery)
        assert data["text"] == "1 done, 1 waiting." and data["company_id"] == str(bakery.id)
        assert "Bread page" in model.sent and "For Bakery" in model.sent
        for private in ("Hidden", "Tooth", "Team", "Dental", "secret", "91", "2027-03-01", "deadline"):
            assert private not in model.sent
        assert AIAction.objects.get().reader_company == bakery

    def test_a_client_of_another_project(self, ai_on, busy, model, draft, make_project, make_client, make_workspace):
        bakery, _ = make_client("Bakery", make_project("ONE"))
        other = make_workspace("Elsewhere")
        dental, _ = make_client("Dental", make_project("FAR", other), workspace=other)
        for company in (bakery, dental):
            assert draft(400, company=company)["field"] == "company_id"
        assert model.calls == []


class TestWhoAndWhen:
    def test_an_empty_project_costs_nothing(self, ai_on, web, model, draft):
        data = draft(400)
        assert data["code"] == "nothing_to_write"
        assert data["error"] == "There's nothing to write about yet. Finish or plan some work first."
        assert model.calls == []

    def test_who_gets_in(self, ai_on, busy, model, draft, add_person, make_client, make_workspace):
        _, contact = make_client("Bakery", busy)
        for user in (add_person("Gail", busy, role=5), contact, make_workspace("Elsewhere").owner):
            draft(403, reader=client_of(user))
        draft(404, reader=client_of(add_person("Zoe")))
        model.says = writes("{done_count} done.")
        draft(reader=client_of(add_person("Omar Reyes", busy)))
        assert len(model.calls) == 1

    def test_two_workspaces(self, ai_on, model, draft, make_project, make_workspace):
        draft(404, project=make_project("FAR", make_workspace("Elsewhere")))
        assert model.calls == []

    def test_what_is_refused(self, ai_on, busy, draft):
        draft(400, today="soon")

    def test_it_can_be_marked(self, ai_on, ws, admin, busy, model, draft):
        model.says = writes("{done_count} done.")
        action_id = draft()["id"]
        update = ProjectUpdate.objects.create(project=busy, author=ws.owner, health="on_track", text="x")
        data = {"record_type": "project_update", "record_id": str(update.id)}
        assert admin.patch(f"{AI}/actions/{action_id}/", data, format="json").status_code == 204
        assert AIAction.objects.get(pk=action_id).accepted_at
