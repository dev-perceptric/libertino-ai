# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who sees, makes and changes which rules, and when a rule loses its owner."""

import pytest
from rest_framework.exceptions import PermissionDenied

from plane.db.models import ProjectMember, WorkspaceMember
from plane.utils.automations.access import (
    can_create,
    can_edit,
    can_switch,
    check_where,
    owner_problem,
    sees_money,
    visible_automations,
)
from plane.utils.automations.errors import ContentError

from .helpers import add_rule

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def rules(ws, tess, web, shop, other):
    return {
        "web": add_rule(tess, ws, name="Web", projects=[web]),
        "shop": add_rule(tess, ws, name="Shop", projects=[shop]),
        "both": add_rule(tess, ws, name="Both", projects=[web, shop]),
        "all": add_rule(tess, ws, name="All"),
        "nowhere": add_rule(tess, ws, name="Nowhere", state="off", is_everywhere=False),
    }


def names(user, slug="northside"):
    return set(visible_automations(user, slug).values_list("name", flat=True))


def test_who_sees_which_rules(rules, tess, omar, lena, gina, other):
    assert names(tess) == {"Web", "Shop", "Both", "All", "Nowhere"}
    assert names(omar) == names(lena) == {"Web", "Both", "All"}
    assert names(gina) == set()
    assert names(other.owner) == set() and names(other.owner, "southside") == {"Theirs"}


def test_who_may_edit(rules, tess, omar, lena, gina):
    assert all(can_edit(tess, rule) for rule in rules.values())
    assert [name for name, rule in rules.items() if can_edit(lena, rule)] == ["web"]
    assert not any(can_edit(user, rule) for user in (omar, gina) for rule in rules.values())


def test_an_admin_changes_only_rules_of_projects_they_work_in(rules, ws, tess, shop):
    ProjectMember.objects.filter(member=tess, project=shop).update(is_active=False)
    assert not can_edit(tess, rules["shop"]) and not can_edit(tess, rules["both"])
    # Stopping a rule is always possible
    assert can_switch(tess, rules["shop"])


def test_who_may_make_rules(ws, tess, omar, lena, gina, web, shop):
    assert can_create(tess, "northside") and can_create(tess, "northside", web.id)
    assert can_create(lena, "northside") and can_create(lena, "northside", web.id)
    assert not can_create(lena, "northside", shop.id)
    assert not can_create(omar, "northside") and not can_create(gina, "northside", web.id)


def test_where_a_rule_may_work(ws, tess, omar, lena, web, shop, other):
    check_where(tess, "northside", True, [])
    check_where(tess, "northside", False, [str(web.id), str(shop.id)])
    check_where(lena, "northside", False, [str(web.id)])
    for user, everywhere, projects in (
        (lena, True, []),
        (lena, False, [web, shop]),
        (lena, False, [shop]),
        (lena, False, []),
        (omar, False, [web]),
    ):
        with pytest.raises(PermissionDenied):
            check_where(user, "northside", everywhere, [str(project.id) for project in projects])
    with pytest.raises(ContentError):
        check_where(tess, "northside", False, [str(other.project.id)])


def test_owner_problem(rules, ws, tess, lena, web):
    of_lena = add_rule(lena, ws, name="Hers", projects=[web])
    assert owner_problem(of_lena) == "" and owner_problem(rules["all"]) == "" and owner_problem(rules["both"]) == ""

    ProjectMember.objects.filter(member=lena).update(role=15)
    assert owner_problem(of_lena) == "owner_lost_access"
    WorkspaceMember.objects.filter(member=lena).update(role=5)
    assert owner_problem(of_lena) == "owner_left"

    WorkspaceMember.objects.filter(member=tess).update(role=15)
    assert owner_problem(rules["all"]) == "owner_lost_access"
    # Still runs that one project
    assert owner_problem(rules["web"]) == ""
    WorkspaceMember.objects.filter(member=tess).update(is_active=False)
    assert owner_problem(rules["web"]) == "owner_left"


def test_an_owner_who_lost_one_of_the_projects(rules, tess, shop, web):
    ProjectMember.objects.filter(member=tess, project=shop).update(is_active=False)
    assert owner_problem(rules["both"]) == "owner_lost_access" and owner_problem(rules["web"]) == ""
    # A project that is gone isn't about the owner
    shop.delete()
    assert owner_problem(rules["both"]) == ""


def test_a_deactivated_or_deleted_account_leaves(rules, tess):
    tess.is_active = False
    tess.save()
    rules["all"].refresh_from_db()
    assert owner_problem(rules["all"]) == "owner_left"
    rules["all"].owner = None
    assert owner_problem(rules["all"]) == "owner_left"


def test_only_people_who_see_every_amount_use_them(ws, tess, omar):
    assert sees_money(tess, "northside") is True
    assert sees_money(omar, "northside") is False
    # Their own budgets aren't enough, because a rule can meet any of them
    WorkspaceMember.objects.filter(member=omar).update(money_access="own")
    assert sees_money(omar, "northside") is False
    WorkspaceMember.objects.filter(member=omar).update(money_access="all")
    assert sees_money(omar, "northside") is True
