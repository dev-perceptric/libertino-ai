# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The imported fixtures are used by name
# ruff: noqa: F401, F811

"""What was for one client never ends up with another."""

import pytest
from django.utils import timezone

from plane.db.models import ClientCompany, ClientCompanyProject, ClientWorkItem
from plane.tests.northside import (
    BASE,
    add_comment,
    admin,
    bakery,
    brand,
    item,
    lumen,
    make_company,
    make_project,
    send_review,
    share,
    web,
    ws,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def both(web, bakery, lumen):
    """Bakery and Lumen both have work in the website project."""
    ClientCompanyProject.objects.create(company=lumen, project=web)


def _share(client, issue, **data):
    url = f"{BASE}/projects/{issue.project_id}/issues/{issue.id}/client/"
    return client.patch(url, {"is_shared": True, **data}, format="json")


def _company(issue):
    return ClientWorkItem.objects.get(issue=issue).company_id


def test_untouched_work_can_switch(admin, both, bakery, lumen, item):
    share(item, bakery)
    assert _share(admin, item, company_id=str(lumen.id)).status_code == 200
    assert _company(item) == lumen.id


@pytest.mark.parametrize("why", ["request", "review", "comment"])
def test_work_a_client_took_part_in_cannot_switch(admin, ws, both, bakery, lumen, item, why):
    row = share(item, bakery, is_request=why == "request")
    if why == "review":
        send_review(row, decision="approved")
    if why == "comment":
        add_comment(item, ws.owner, access="EXTERNAL")
    response = _share(admin, item, company_id=str(lumen.id))
    assert response.status_code == 400 and response.data["error"]
    assert _company(item) == bakery.id


@pytest.mark.parametrize("why", ["archived", "off the project"])
def test_work_of_a_client_who_left_is_not_handed_to_the_other(admin, web, both, bakery, item, why):
    share(item, bakery, is_shared=False)
    if why == "archived":
        ClientCompany.objects.filter(pk=bakery.id).update(archived_at=timezone.now())
    else:
        ClientCompanyProject.objects.filter(company=bakery, project=web).delete()
    response = _share(admin, item)
    assert (response.status_code, response.data["error"]) == (400, "Pick the client to share this with.")
    assert _company(item) == bakery.id
