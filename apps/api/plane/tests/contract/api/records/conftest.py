# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Someone with an API key, next to the same person in the app."""

import pytest
from rest_framework.test import APIClient

from plane.db.models import APIToken
from plane.tests.contract.app.reach.conftest import (  # noqa: F401
    admin,
    bakery,
    budget_ws,
    clock,
    deal_ws,
    eager,
    elsewhere,
    everything,
    make_client,
    make_project,
    mia,
    no_money,
    person,
    southside,
    version_of,
    web,
    ws,
)


class Key(APIClient):
    """Sends an API key, and nothing of a session."""

    def __init__(self, user, slug="northside"):
        super().__init__()
        self.user = user
        self.base = f"/api/v1/workspaces/{slug}/"
        self.credentials(HTTP_X_API_KEY=APIToken.objects.create(user=user, label="Tests").token)

    def call(self, method, path, data=None):
        return getattr(self, method)(self.base + path, data, format="json" if method != "get" else None)

    def ok(self, method, path, data=None):
        response = self.call(method, path, data)
        assert response.status_code in (200, 201, 204), (response.status_code, response.data)
        return response.data

    def rows(self, path):
        return self.ok("get", path)["results"]


@pytest.fixture
def key_for():
    """The key of a user, or of a ``Person`` of the app's tests."""

    def make(user, slug="northside"):
        return Key(getattr(user, "user", user), slug)

    return make
