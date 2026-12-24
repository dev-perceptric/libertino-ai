# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import os

stripe_config_variables = [
    {
        # "connect": every agency connects an account of its own. "own": the keys are of the one agency that uses this
        # server
        "key": "STRIPE_KEYS",
        "value": os.environ.get("STRIPE_KEYS", "connect"),
        "category": "STRIPE",
        "is_encrypted": False,
    },
    {
        "key": "STRIPE_SECRET_KEY",
        "value": os.environ.get("STRIPE_SECRET_KEY", ""),
        "category": "STRIPE",
        "is_encrypted": True,
    },
    {
        "key": "STRIPE_MESSAGE_SECRET",
        "value": os.environ.get("STRIPE_MESSAGE_SECRET", ""),
        "category": "STRIPE",
        "is_encrypted": True,
    },
]

extended_config_variables = [*stripe_config_variables]
