# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Module imports
from plane.api.views.records.base import PAGE, READ_ONLY, KeyView, Shape
from plane.app.views.contact import ContactEndpoint, ContactsEndpoint

# What someone may do in the portal, and notes, are only changed in the app
FIELDS = frozenset({"name", "email", "company_id", "job_title", "phone"})
CONTACT = Shape(
    *("id", "name", "email", "job_title", "phone", "portal"),
    company=Shape("id", "name", "stage"),
)


class ContactsAPI(KeyView, ContactsEndpoint):
    shape = CONTACT
    http_method_names = [*READ_ONLY, "post"]
    takes = {"post": FIELDS}
    reads = PAGE | {"search", "stage", "company"}


class ContactAPI(KeyView, ContactEndpoint):
    shape = CONTACT
    http_method_names = [*READ_ONLY, "patch", "delete"]
    takes = {"patch": FIELDS}
