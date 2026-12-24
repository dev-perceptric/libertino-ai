# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which door a change came in through. The code that saves something doesn't know, so the view says it here."""

# Python imports
from contextlib import contextmanager
from contextvars import ContextVar

_source: ContextVar[str] = ContextVar("source", default="app")


def current_source() -> str:
    """The ``source`` of what's being changed right now: "app", unless someone uses a key."""
    return _source.get()


@contextmanager
def acting_through(source: str):
    """Everything that's recorded inside of it says it came from here."""
    token = _source.set(source)
    try:
        yield
    finally:
        _source.reset(token)
