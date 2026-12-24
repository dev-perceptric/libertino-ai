# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Turning modules on and off: who may, what goes along, and what is left when one is off."""

from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory, force_authenticate

from plane.app.views.base import BaseAPIView
from plane.db.models import Issue, Timer
from plane.tests.team import BASE, OTHER, client_for
from plane.utils import modules
from plane.utils.modules import MODULES, NeedsModule, module_on, modules_on, turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

SWITCHES = f"{BASE}/module-switches/"
STANDARD = {"projects", "clients", "time"}


def _switch(client, key, is_on, url=SWITCHES):
    return client.patch(url, {"key": key, "is_on": is_on}, format="json")


def _on(response):
    return {row["key"] for row in response.data["modules"] if row["is_on"]}


@pytest.fixture
def all_built(monkeypatch):
    """As if every module were in this build."""
    monkeypatch.setattr(modules, "AVAILABLE", MODULES)


class TestSwitches:
    def test_new_workspace_has_projects_clients_and_time(self, ws):
        assert modules_on(ws.slug) == STANDARD
        assert module_on(ws.slug, "time") is True
        assert module_on(ws.slug, "planning") is False
        with pytest.raises(KeyError):
            module_on(ws.slug, "x")

    def test_only_built_modules_are_listed(self, admin):
        response = admin.get(SWITCHES)
        assert response.status_code == 200
        assert response.data["modules"] == [
            {"key": "projects", "is_on": True, "can_switch": False, "needs": None, "needed_by": []},
            {"key": "clients", "is_on": True, "can_switch": True, "needs": None, "needed_by": []},
            {"key": "time", "is_on": True, "can_switch": True, "needs": None, "needed_by": []},
            {"key": "planning", "is_on": False, "can_switch": True, "needs": None, "needed_by": []},
            {"key": "time_off", "is_on": False, "can_switch": True, "needs": None, "needed_by": []},
            {"key": "budgets", "is_on": False, "can_switch": True, "needs": None, "needed_by": ["billing", "sales"]},
            {"key": "billing", "is_on": False, "can_switch": True, "needs": "budgets", "needed_by": []},
            {"key": "sales", "is_on": False, "can_switch": True, "needs": "budgets", "needed_by": []},
            {"key": "reports", "is_on": False, "can_switch": True, "needs": None, "needed_by": []},
            {"key": "automations", "is_on": False, "can_switch": True, "needs": None, "needed_by": []},
            {"key": "ai", "is_on": False, "can_switch": True, "needs": None, "needed_by": []},
        ]

    def test_turn_off_and_on_again(self, admin, ws):
        response = _switch(admin, "clients", False)
        assert (response.status_code, response.data["changed"]) == (200, ["clients"])
        assert _on(response) == {"projects", "time"} == modules_on(ws.slug)
        assert _switch(admin, "clients", False).data["changed"] == []
        assert _switch(admin, "clients", True).data["changed"] == ["clients"]
        assert modules_on(ws.slug) == STANDARD

    def test_billing_turns_budgets_on(self, admin, ws, all_built):
        response = _switch(admin, "billing", True)
        assert response.data["changed"] == ["budgets", "billing"]
        assert modules_on(ws.slug) == STANDARD | {"budgets", "billing"}
        rows = {row["key"]: row for row in response.data["modules"]}
        assert rows["billing"]["needs"] == "budgets"
        assert rows["budgets"]["needed_by"] == ["billing", "sales"]

    def test_turning_budgets_off_turns_off_what_needs_it(self, ws, all_built):
        assert turn_on(ws, "billing", "sales") == {"budgets", "billing", "sales"}
        assert turn_off(ws, "budgets") == {"budgets", "billing", "sales"}
        assert modules_on(ws.slug) == STANDARD
        assert turn_on(ws, "budgets") == {"budgets"}
        assert modules_on(ws.slug) == STANDARD | {"budgets"}

    def test_projects_cannot_be_turned_off(self, admin, ws):
        response = _switch(admin, "projects", False)
        assert response.status_code == 400
        assert response.data == {"error": "Projects can't be turned off. Everything else builds on it."}
        with pytest.raises(ValueError):
            turn_off(ws, "projects")

    @pytest.mark.parametrize("key", ["x", "billing", "", None, ["time"]])
    def test_unknown_or_unbuilt_module_is_refused(self, admin, key):
        response = _switch(admin, key, True)
        assert (response.status_code, response.data) == (400, {"error": "There's no module with that name here."})

    @pytest.mark.parametrize("value", ["false", None, 1])
    def test_the_switch_is_on_or_off(self, admin, ws, value):
        assert _switch(admin, "clients", value).status_code == 400
        assert modules_on(ws.slug) == STANDARD

    def test_members_read_and_guests_do_not(self, person, other_ws, ws):
        member, guest, outsider = client_for(person()), client_for(person(role=5)), client_for(other_ws.owner)
        assert member.get(SWITCHES).status_code == 200
        assert _switch(member, "clients", False).status_code == 403
        for client in (guest, outsider):
            assert client.get(SWITCHES).status_code == 403
            assert _switch(client, "clients", False).status_code == 403
        assert modules_on(ws.slug) == STANDARD

    def test_switches_stay_in_their_workspace(self, admin, other_ws):
        _switch(admin, "clients", False)
        assert modules_on(other_ws.slug) == STANDARD
        assert _on(client_for(other_ws.owner).get(f"{OTHER}/module-switches/")) == STANDARD

    def test_a_running_timer_is_paused_with_time(self, ws, project, person, other_ws):
        """Turned on again weeks later, it doesn't show hundreds of hours."""
        issue = Issue.objects.create(name="Homepage", project=project, workspace=ws)
        started = timezone.now() - timedelta(hours=2)
        timer = Timer.objects.create(issue=issue, project=project, user=ws.owner, running_since=started, seconds=60)
        paused = Timer.objects.create(issue=issue, project=project, user=person(), seconds=30)
        turn_off(ws, "time")
        timer.refresh_from_db()
        assert timer.running_since is None
        assert 7255 <= timer.seconds <= 7265
        turn_on(ws, "time")
        timer.refresh_from_db()
        paused.refresh_from_db()
        assert timer.running_since is None
        assert paused.seconds == 30


def test_view_of_a_module_that_is_off_answers_404(ws):
    class PlanEndpoint(NeedsModule, BaseAPIView):
        module = "planning"

        def get(self, request, slug):
            return Response({"plan": []})

    def ask(user=None):
        request = APIRequestFactory().get("/plan/")
        if user:
            force_authenticate(request, user=user)
        return PlanEndpoint.as_view()(request, slug=ws.slug)

    assert ask().status_code == 401
    off = ask(ws.owner)
    assert (off.status_code, off.data) == (404, {"error": "This part is turned off in this workspace."})
    turn_on(ws, "planning")
    assert ask(ws.owner).status_code == 200
