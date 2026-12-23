# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Request bodies without the keys only the server may set.

Many views hand the body of a request on to ``issue_activity``. There ``_source`` and ``_depth`` say where a
change came from, and automations, bulk changes and emails to clients act on them.
"""

# Third party imports
from rest_framework import parsers

SERVER_KEYS = ("_source", "_depth")


def without_server_keys(data):
    """``data`` as it came, or a copy without these keys. Lists and bare values stay as they are."""
    if not isinstance(data, dict) or not any(key in data for key in SERVER_KEYS):
        return data
    data = data.copy()
    for key in SERVER_KEYS:
        data.pop(key, None)
    return data


class JSONParser(parsers.JSONParser):
    def parse(self, *args, **kwargs):
        return without_server_keys(super().parse(*args, **kwargs))


class FormParser(parsers.FormParser):
    def parse(self, *args, **kwargs):
        return without_server_keys(super().parse(*args, **kwargs))


class MultiPartParser(parsers.MultiPartParser):
    def parse(self, *args, **kwargs):
        parsed = super().parse(*args, **kwargs)
        parsed.data = without_server_keys(parsed.data)
        return parsed
