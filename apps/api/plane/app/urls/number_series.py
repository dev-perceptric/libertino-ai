# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.number_series import NumberSeriesEndpoint

urlpatterns = [
    path("workspaces/<str:slug>/number-series/", NumberSeriesEndpoint.as_view(), name="number-series"),
]
