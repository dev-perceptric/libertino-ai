# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Turning AI help on, the key, the limit, and what it cost."""

import threading
from datetime import datetime, timedelta, timezone as tz
from decimal import Decimal
from unittest import mock
from uuid import uuid4

import pytest
from django.db import close_old_connections
from django.utils import timezone

from plane.db.models import AIAction, AISettings, AIUsage, WorkspaceMember
from plane.license.models import InstanceConfiguration
from plane.license.utils.encryption import decrypt_data, encrypt_data
from plane.tests.contract.app.ai_fixtures import *  # noqa: F403
from plane.tests.contract.app.ai_fixtures import AI, KEY, client_of, turn_on
from plane.utils.ai import gate
from plane.utils.ai.providers import AIError, shape

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

SETTINGS = f"{AI}/settings/"
READY = {
    "provider": "claude",
    "api_key": KEY,
    "quick_model": "quick-1",
    "strong_model": "strong-1",
    "quick_input_price": "0.5",
    "quick_output_price": "2.5",
    "strong_input_price": "3",
    "strong_output_price": "15",
    "monthly_limit": "40",
    "is_on": True,
}
FOR_MEMBERS = {"is_on", "features", "left_out_project_ids", "left_out_client_ids", "is_admin"}


@pytest.fixture
def list_models():
    rows = [{"id": "quick-1", "name": "Quick 1"}, {"id": "strong-1", "name": "Strong 1"}]
    with mock.patch("plane.utils.ai.providers.list_models", return_value=rows) as call:
        yield call


@pytest.fixture
def change(admin, model, list_models):
    model.says = {"ok": True}

    def patch(status=200, **data):
        response = admin.patch(SETTINGS, data, format="json")
        assert response.status_code == status, response.data
        return response.json()

    return patch


class TestSettings:
    def test_it_starts_off(self, admin, add_person, model, list_models):
        for reader in (admin, client_of(add_person("Omar Reyes"))):
            data = reader.get(SETTINGS).json()
            assert data["is_on"] is False
        assert model.calls == [] and not list_models.called

    def test_turning_it_on(self, change, model, list_models):
        data = change(**READY)
        assert {key: data[key] for key in ("is_on", "provider", "has_key", "quick_model", "monthly_limit")} == {
            "is_on": True, "provider": "claude", "has_key": True, "quick_model": "quick-1", "monthly_limit": "40.00",
        }  # fmt: skip
        assert (data["quick_input_price"], data["strong_output_price"]) == ("0.5000", "15.0000")
        assert data["key_added_at"]
        list_models.assert_called_once_with("claude", KEY)
        # One short test question each
        assert [call["model"] for call in model.calls] == ["quick-1", "strong-1"]
        # Saving something else asks nothing
        change(monthly_limit="60")
        assert len(model.calls) == 2 and list_models.call_count == 1

    def test_the_key_never_comes_back(self, change, admin, ws):
        saved = change(**READY)
        assert KEY not in str(saved)
        for path in ("settings", "models", "usage"):
            response = admin.get(f"{AI}/{path}/")
            assert response.status_code == 200 and KEY not in response.content.decode()
        column = AISettings.objects.get(workspace=ws).api_key
        assert KEY not in column and decrypt_data(column) == KEY

    def test_a_wrong_key_isnt_saved(self, change, list_models, ws):
        change(**READY)
        list_models.side_effect = AIError("bad_key", provider="claude")
        data = change(400, api_key="sk-typo")
        assert (data["code"], data["field"]) == ("key_refused", "api_key")
        assert decrypt_data(AISettings.objects.get(workspace=ws).api_key) == KEY

    def test_a_key_that_cant_be_stored(self, change, ws):
        with mock.patch("plane.app.views.ai.encrypt_data", return_value=""):
            change(503, provider="claude", api_key=KEY)
        assert AISettings.objects.get(workspace=ws).api_key == ""

    def test_removing_the_key_turns_ai_off(self, change):
        change(**READY)
        data = change(api_key="")
        assert (data["is_on"], data["has_key"], data["key_added_at"]) == (False, False, None)

    def test_another_provider_starts_over(self, change):
        change(**READY)
        data = change(provider="openai")
        assert (data["provider"], data["is_on"], data["has_key"]) == ("openai", False, False)
        assert (data["quick_model"], data["strong_model"], data["quick_input_price"]) == ("", "", None)

    @pytest.mark.parametrize(
        "field, empty",
        [
            ("api_key", ""), ("quick_model", ""), ("strong_model", ""), ("quick_input_price", None),
            ("quick_output_price", None), ("strong_input_price", None), ("strong_output_price", None),
            ("monthly_limit", "0"),
        ],
    )  # fmt: skip
    def test_turning_on_needs_a_key_models_prices_and_a_limit(self, change, ws, field, empty):
        data = change(400, **{**READY, field: empty})
        assert data["field"] == field and data["error"].endswith(".") and data["code"]
        assert AISettings.objects.get(workspace=ws).is_on is False
        # And it can't be taken away while it's on
        change(**READY)
        if field != "api_key":
            assert change(400, **{field: empty})["field"] == field

    @pytest.mark.parametrize(
        "field, value",
        [("provider", "else"), ("quick_input_price", "-1"), ("features", ["hours"]), ("api_key", "x" * 501)],
    )
    def test_what_is_refused(self, change, field, value):
        assert change(400, **{field: value})["field"] == field

    def test_a_model_this_key_cant_use(self, change, model, ws):
        change(**READY)
        model.says = AIError("no_model", provider="claude")
        data = change(400, strong_model="gone-1")
        assert (data["code"], data["field"]) == ("model_refused", "strong_model")
        assert AISettings.objects.get(workspace=ws).strong_model == "strong-1"

    def test_an_unreadable_key_says_so(self, change, admin, ws, list_models):
        change(**READY)
        list_models.reset_mock()
        AISettings.objects.filter(workspace=ws).update(api_key="made with another secret")
        response = admin.get(f"{AI}/models/")
        assert response.status_code == 503
        assert response.json() == {
            "error": "There's no key that works. An admin can add one in Settings > AI.",
            "code": "no_key",
        }
        assert not list_models.called
        assert change(400, is_on=True)["field"] == "api_key"

    def test_models_come_from_the_provider(self, change, admin):
        assert admin.get(f"{AI}/models/").json()["code"] == "no_key"
        change(provider="claude", api_key=KEY)
        assert admin.get(f"{AI}/models/").json()["models"][0] == {"id": "quick-1", "name": "Quick 1"}

    def test_the_servers_key_can_be_used(self, change, admin, model):
        assert change(400, uses_server_key=True)["field"] == "uses_server_key"
        for key, value, is_encrypted in (
            ("LLM_API_KEY", encrypt_data("sk-server"), True), ("LLM_PROVIDER", "openai", False),
        ):  # fmt: skip
            InstanceConfiguration.objects.update_or_create(
                key=key, defaults={"value": value, "category": "AI", "is_encrypted": is_encrypted}
            )
        assert admin.get(SETTINGS).json()["server_provider"] == "openai"
        ready = {key: value for key, value in READY.items() if key not in ("provider", "api_key")}
        data = change(**ready, uses_server_key=True)
        assert (data["is_on"], data["provider"], data["has_key"], data["uses_server_key"]) == (
            True, "openai", False, True,
        )  # fmt: skip
        assert "sk-server" not in str(data)
        assert model.calls[-1]["key"] == "sk-server"
        # An own key takes its place
        data = change(api_key=KEY)
        assert (data["uses_server_key"], data["has_key"]) == (False, True)

    def test_when_the_server_gets_another_provider(self, change, admin, ws):
        turn_on(ws)
        AISettings.objects.update(uses_server_key=True, api_key="")
        assert admin.get(f"{AI}/models/").json()["code"] == "no_key"

    def test_members_only_see_whats_on(self, change, ws, make_project, make_client, add_person):
        mine, other, hers = make_project("ONE"), make_project("TWO"), make_project("SUN")
        bakery, _ = make_client("Bakery", hers)
        saved = change(
            **READY,
            features=["writing"],
            left_out_project_ids=[str(mine.id), str(other.id)],
            left_out_client_ids=[str(bakery.id)],
        )
        assert set(saved["left_out_project_ids"]) == {str(mine.id), str(other.id)}
        assert saved["left_out_with_client_project_ids"] == [str(hers.id)]
        data = client_of(add_person("Omar Reyes", mine, hers)).get(SETTINGS).json()
        assert set(data) == FOR_MEMBERS
        assert (data["is_on"], data["features"], data["is_admin"]) == (True, ["writing"], False)
        # The one they can't open isn't named
        assert set(data["left_out_project_ids"]) == {str(mine.id), str(hers.id)}
        assert data["left_out_client_ids"] == [str(bakery.id)]

    def test_a_deleted_project_isnt_listed(self, change, web):
        change(left_out_project_ids=[str(web.id)])
        type(web).objects.filter(pk=web.id).update(deleted_at=timezone.now())
        assert change(monthly_limit="20")["left_out_project_ids"] == []

    def test_things_from_another_workspace_are_refused(self, change, make_workspace, make_project, make_client):
        other = make_workspace("Elsewhere")
        project = make_project("FAR", other)
        company, _ = make_client("Dental", workspace=other)
        assert change(400, left_out_project_ids=[str(project.id)])["field"] == "left_out_project_ids"
        assert change(400, left_out_client_ids=[str(company.id)])["field"] == "left_out_client_ids"
        assert change(400, left_out_project_ids=[str(uuid4())])["field"] == "left_out_project_ids"

    def test_two_workspaces_dont_share_settings(self, change, make_workspace, model):
        other = make_workspace("Elsewhere")
        change(**READY)
        theirs = client_of(other.owner)
        data = theirs.get("/api/workspaces/elsewhere/ai/settings/").json()
        assert (data["is_on"], data["has_key"]) == (False, False)
        assert theirs.get(SETTINGS).status_code == 403
        assert theirs.patch(SETTINGS, {"is_on": False}, format="json").status_code == 403

    def test_only_admins_change_it(self, add_person, make_client, web, ws):
        _, contact = make_client("Bakery", web)
        people = [(add_person("Omar Reyes", web), 200), (add_person("Gail", web, role=5), 403), (contact, 403)]
        for user, status in people:
            reader = client_of(user)
            assert reader.get(SETTINGS).status_code == status
            assert reader.patch(SETTINGS, {"monthly_limit": "1"}, format="json").status_code == 403
            assert reader.get(f"{AI}/models/").status_code == 403
            assert reader.get(f"{AI}/usage/").status_code == 403

    def test_two_admins_at_once(self, change, ws, model):
        """The other admin picks another provider while this one's model is being tested."""
        change(**READY)

        def someone_else(data):
            AISettings.objects.get(workspace=ws).delete(soft=False)
            AISettings.objects.create(workspace=ws, provider="openai")
            return {"ok": True}

        model.says = someone_else
        data = change(409, quick_model="quick-2")
        assert "someone else" in data["error"].lower() and data["code"] == "settings_changed"
        assert AISettings.objects.get(workspace=ws).quick_model == ""


def _ask(settings, user, feature="writing", strong=False):
    return gate.run(settings, user, feature, system="Rules", data={"text": "Zebra"}, schema=shape(ok={}), strong=strong)


@pytest.fixture
def usage(admin):
    def get(**params):
        response = admin.get(f"{AI}/usage/", params)
        assert response.status_code == 200, response.data
        return response.json()

    return get


class TestUse:
    def test_it_adds_up_per_month_person_and_feature(self, ai_on, ws, model, usage, add_person):
        omar = add_person("Omar Reyes")
        for _ in range(2):
            _ask(ai_on, ws.owner)
        _ask(ai_on, omar)
        _ask(ai_on, omar, "summary")
        data = usage()
        assert (data["questions"], data["cost"], data["limit"]) == (4, "0.008000", "50.00")
        rows = {(row["person"], row["feature"]): row for row in data["rows"]}
        assert set(rows) == {("Tess Hill", "writing"), ("Omar Reyes", "writing"), ("Omar Reyes", "summary")}
        row = rows["Tess Hill", "writing"]
        assert row == {
            "person_id": str(ws.owner.id), "person": "Tess Hill", "feature": "writing", "questions": 2,
            "input_tokens": 2000, "output_tokens": 400, "cost": "0.004000",
        }  # fmt: skip

    def test_each_model_has_its_own_price(self, ai_on, ws, model, usage):
        AISettings.objects.update(strong_input_price=3, strong_output_price=15)
        ai_on.refresh_from_db()
        _ask(ai_on, ws.owner, strong=True)
        assert model.calls[0]["model"] == "strong-1"
        assert usage()["cost"] == "0.006000"

    def test_an_answer_that_failed_still_counts(self, ai_on, ws, model, usage):
        model.says = AIError("refused", provider="claude", usage=(1000, 200))
        with pytest.raises(AIError):
            _ask(ai_on, ws.owner)
        model.says = AIError("unreachable", provider="claude")
        with pytest.raises(AIError):
            _ask(ai_on, ws.owner)
        data = usage()
        assert (data["questions"], data["cost"]) == (1, "0.002000")

    def test_a_long_text_gets_more_time(self, ai_on, ws, model):
        for words in (1, 2_000, 20_000):
            gate.run(
                ai_on, ws.owner, "writing", system="", data={"text": "word " * words}, schema=shape(ok={}), strong=False
            )
        seconds = [call["seconds"] for call in model.calls]
        assert seconds[0] == 30 and 60 <= seconds[1] < 90 and seconds[2] == 90

    def test_it_stops_at_the_limit(self, ai_on, ws, model):
        AIUsage.objects.create(workspace=ws, month=gate.month_of(ws), person=ws.owner, feature="writing", cost=50)
        with pytest.raises(AIError) as caught:
            _ask(ai_on, ws.owner)
        assert caught.value.code == "limit_reached" and model.calls == []

    def test_last_month_and_other_workspaces_dont_count(self, ai_on, ws, model, make_workspace):
        month = gate.month_of(ws)
        for workspace, when in ((ws, month - timedelta(days=1)), (make_workspace("Elsewhere"), month)):
            AIUsage.objects.create(workspace=workspace, month=when, feature="writing", cost=50)
        _ask(ai_on, ws.owner)
        assert len(model.calls) == 1

    def test_it_warns_once_at_80_percent(self, ai_on, ws, model, add_person, change):
        left = add_person("Gone Admin", role=20)
        WorkspaceMember.objects.filter(member=left).update(is_active=False)
        add_person("Omar Reyes")
        ai_on.monthly_limit = Decimal("0.01")
        ai_on.save()
        # 20 percent each
        with mock.patch("plane.utils.ai.gate.notify") as notify:
            for _ in range(3):
                _ask(ai_on, ws.owner)
            assert not notify.called
            _ask(ai_on, ws.owner)
            _ask(ai_on, ws.owner)
        assert notify.call_count == 1
        assert list(notify.call_args.args[0]) == [ws.owner]
        assert notify.call_args.kwargs["text_key"] == "ai_assistant.limit_near"
        # A new limit can be reached again
        change(monthly_limit="0.02")
        assert AISettings.objects.get().warned_month is None

    def test_the_month_follows_the_workspace_clock(self, ai_on, ws, model, usage):
        ws.timezone = "Asia/Tokyo"
        ws.save()
        AIUsage.objects.create(workspace=ws, month="2026-12-01", person=ws.owner, feature="writing", cost=50)
        with mock.patch.object(timezone, "now", return_value=datetime(2026, 12, 31, 16, tzinfo=tz.utc)):
            assert str(gate.month_of(ws)) == "2027-01-01"
            assert gate.spent(ws, gate.month_of(ws)) == 0
            _ask(ai_on, ws.owner)
            data = usage()
        assert (data["month"], data["cost"], data["months"]) == (
            "2027-01-01", "0.002000", ["2027-01-01", "2026-12-01"],
        )  # fmt: skip
        assert usage(month="2026-12-01")["cost"] == "50.000000"

    def test_a_month_that_isnt_one(self, admin):
        assert admin.get(f"{AI}/usage/", {"month": "soon"}).status_code == 400

    def test_it_never_shows_what_was_asked(self, ai_on, ws, model, usage):
        _ask(ai_on, ws.owner)
        AIAction.objects.create(workspace=ws, person=ws.owner, feature="writing", kind="shorter", suggestion="Zebra")
        assert "Zebra" not in str(usage())

    def test_someone_who_left_still_counts(self, ai_on, ws, usage):
        AIUsage.objects.create(workspace=ws, month=gate.month_of(ws), person=None, feature="writing", cost=1)
        assert usage()["rows"][0]["person"] == ""


@pytest.mark.django_db(transaction=True)
def test_two_answers_at_once_both_count(ai_on, ws, model):
    together = threading.Barrier(2)
    ai_on.monthly_limit = Decimal("0.01")
    ai_on.save()
    model.tokens = 2000, 400

    def says(data):
        together.wait(timeout=10)
        return {}

    model.says = says

    def one():
        try:
            _ask(AISettings.objects.get(), ws.owner)
        finally:
            close_old_connections()

    with mock.patch("plane.utils.ai.gate.notify") as notify:
        threads = [threading.Thread(target=one) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(20)
    row = AIUsage.objects.get()
    assert (row.questions, row.input_tokens, str(row.cost)) == (2, 4000, "0.008000")
    # Together they passed 80 percent, and only one of them says so
    assert notify.call_count == 1


class TestWhatsLeftOut:
    def _code(self, *args, **kwargs):
        with pytest.raises(AIError) as caught:
            gate.check(*args, **kwargs)
        return caught.value.code

    def test_off(self, ws, web):
        assert self._code(ws.owner, "northside", "writing", project_id=web.id) == "off"

    def test_a_kind_of_help_that_is_off(self, ai_on, ws, web):
        ai_on.features = ["summary"]
        ai_on.save()
        assert self._code(ws.owner, "northside", "writing", project_id=web.id) == "feature_off"
        assert gate.check(ws.owner, "northside", "summary", project_id=web.id) == ai_on

    def test_a_project(self, ai_on, ws, web):
        ai_on.left_out_projects.add(web)
        assert self._code(ws.owner, "northside", "writing", project_id=web.id) == "left_out"

    def test_a_left_out_client_takes_their_projects_along(self, ai_on, ws, web, make_project, make_client):
        shared, free = make_project("ONE"), make_project("TWO")
        bakery, _ = make_client("Bakery", web, shared)
        dental, _ = make_client("Dental", shared, free)
        ai_on.left_out_clients.add(bakery)
        assert gate.left_out_project_ids(ai_on) == {web.id, shared.id}
        assert gate.open_project_ids(ws.owner, "northside", ai_on) == {free.id}
        assert self._code(ws.owner, "northside", "summary", company_id=bakery.id) == "left_out_client"
        assert gate.check(ws.owner, "northside", "summary", company_id=dental.id)

    def test_ids_they_cant_open(self, ai_on, web, make_workspace, make_project, make_client, add_person):
        omar = add_person("Omar Reyes")
        other = make_workspace("Elsewhere")
        company, _ = make_client("Dental", workspace=other)
        far = make_project("FAR", other)
        for kwargs in ({"project_id": web.id}, {"project_id": far.id}, {"company_id": company.id}):
            with pytest.raises(Exception) as caught:
                gate.check(omar, "northside", "summary", **kwargs)
            assert type(caught.value).__name__ == "Http404"
