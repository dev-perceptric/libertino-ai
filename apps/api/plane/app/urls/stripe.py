# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.billing.stripe_message import StripeMessageEndpoint

urlpatterns = [
    # Not in a workspace: one address hears about every account
    path("stripe/messages/", StripeMessageEndpoint.as_view(), name="stripe-messages"),
]
