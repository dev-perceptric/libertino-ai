# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The way in for API keys to clients, deals, invoices and the other new records.

The views here are the app's own, behind another way of signing in. So the filters, the checks, the locks and the
history are the same, and a key never does more than its person. An answer of the app can hold links that work without
signing in, notes and names of private projects. That's why each view lists what may leave, in its ``shape``.
"""

# Django imports
from django.http import QueryDict

# Third party imports
from rest_framework import status
from rest_framework.exceptions import ParseError
from rest_framework.response import Response

# Module imports
from plane.api.middleware.api_authentication import APIKeyAuthentication
from plane.api.rate_limit import ApiKeyRateThrottle
from plane.app.permissions import ROLE
from plane.utils.origin import acting_through

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
PAGE = frozenset({"limit", "offset"})
# What an error says. Next to these, the fields with a list of what's wrong with them
ABOUT_ERRORS = ("error", "field", "code")
WRITES = {"post", "patch", "put"}
READ_ONLY = ["get", "head", "options"]
NO_FIELDS = "Send the fields as a JSON object."


class Shape:
    """The names that may be in an answer: ``Shape("id", "total", client=Shape("id", "name"), lines=[Shape("text")])``.

    A name that isn't there is left out, and one that nobody listed never leaves. The same goes for a single value
    that became an object or a list.
    """

    def __init__(self, *names, lists=(), **parts):
        self.names, self.lists, self.parts = frozenset(names), frozenset(lists), parts

    def cut(self, data: dict) -> dict:
        kept = {}
        for name, value in data.items():
            if name in self.parts:
                kept[name] = self._part(self.parts[name], value)
            elif name in self.lists:
                kept[name] = [row for row in value if not isinstance(row, (dict, list))]
            elif name in self.names and not isinstance(value, (dict, list, tuple, set)):
                kept[name] = value
        return kept

    @staticmethod
    def _part(part, value):
        if value is None:
            return None
        return [part[0].cut(row) for row in value] if isinstance(part, list) else part.cut(value)


def error_data(data) -> dict:
    """What went wrong, without the record that some answers of the app show next to it."""
    if not isinstance(data, dict):
        data = {"error": data}
    kept = {name: _text(data[name]) for name in ABOUT_ERRORS if data.get(name)}
    if "error" not in kept and "detail" in data:
        kept["error"] = _text(data["detail"])
    for name, value in data.items():
        if name not in kept and isinstance(value, list) and value and all(isinstance(row, str) for row in value):
            kept[name] = [str(row) for row in value]
    return kept


def _text(value) -> str:
    while isinstance(value, (list, dict)) and value:
        value = next(iter(value.values() if isinstance(value, dict) else value))
    return str(value or "")


class KeyView:
    """Goes before a view of the app: ``class DealsAPI(KeyView, DealsEndpoint)``."""

    authentication_classes = [APIKeyAuthentication]
    shape: Shape
    # The fields a method takes. Any other one is a 400, so nobody thinks that it was saved
    takes: dict[str, frozenset] = {}
    # The questions that are passed on to the view. The rest is dropped
    reads: frozenset = frozenset()

    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__(**kwargs)
        if not isinstance(getattr(cls, "shape", None), Shape):
            raise TypeError(f"{cls.__name__} has to say what may leave, in shape.")
        if not any("http_method_names" in vars(parent) for parent in cls.__mro__ if issubclass(parent, KeyView)):
            raise TypeError(f"{cls.__name__} has to say what a key can do, in http_method_names.")
        if missing := WRITES.intersection(cls.http_method_names) - set(cls.takes):
            raise TypeError(f"{cls.__name__} has to say which fields it takes for {', '.join(sorted(missing))}.")

    def dispatch(self, request, *args, **kwargs):
        with acting_through("api"):
            return super().dispatch(request, *args, **kwargs)

    def initialize_request(self, request, *args, **kwargs):
        # The log of the API would fill up with amounts, addresses and notes
        request.keeps_no_bodies = True
        asked = QueryDict(mutable=True)
        for name in self.reads.intersection(request.GET):
            asked.setlist(name, request.GET.getlist(name))
        request.GET = asked
        return super().initialize_request(request, *args, **kwargs)

    def get_throttles(self):
        return [ApiKeyRateThrottle()]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.check_fields(request)

    def check_fields(self, request):
        method = request.method.lower()
        if method not in WRITES:
            return
        if not isinstance(request.data, dict):
            raise ParseError({"error": NO_FIELDS})
        for name in request.data:
            if name not in self.takes[method]:
                raise ParseError({"error": f"You can't set {name} here. Leave it out.", "field": name})

    def finalize_response(self, request, response, *args, **kwargs):
        response.data = self.cut(response)
        response = super().finalize_response(request, response, *args, **kwargs)
        for name in ("X-RateLimit-Remaining", "X-RateLimit-Reset"):
            if request.META.get(name) is not None:
                response[name] = request.META[name]
        return response

    def cut(self, response: Response):
        data = response.data
        if response.status_code >= status.HTTP_400_BAD_REQUEST:
            return error_data(data)
        if data is None:
            return None
        if "results" in data:
            return {"results": [self.shape.cut(row) for row in data["results"]], "total": data["total"]}
        return self.shape.cut(data)
