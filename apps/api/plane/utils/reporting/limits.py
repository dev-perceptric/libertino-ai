# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How long a report may keep the database busy."""

# Python imports
import time
from contextlib import contextmanager

# Django imports
from django.db import OperationalError, connection, transaction

# What a page waits for before a report moves to the background
PAGE_SECONDS = 2
RECORDS_SECONDS = 10
FILE_SECONDS = 30
JOB_SECONDS = 60
# Long files take most of their time to write, and nobody is waiting
FILE_JOB_SECONDS = 10 * 60

QUERY_CANCELED = "57014"


class TooSlow(Exception):
    """The time is up."""


@contextmanager
def limited_time(seconds):
    """Stops the queries inside once they've taken this long together, and raises ``TooSlow``."""
    end = time.monotonic() + seconds

    def within_the_time_left(execute, sql, params, many, context):
        left = end - time.monotonic()
        if left <= 0:
            raise TooSlow
        # Straight to the driver, so this doesn't count as a query itself
        connection.connection.execute(f"SET LOCAL statement_timeout = {max(1, int(left * 1000))}")
        return execute(sql, params, many, context)

    try:
        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("SELECT current_setting('statement_timeout')")
                before = cursor.fetchone()[0]
            with connection.execute_wrapper(within_the_time_left):
                yield
            # Inside a longer transaction the setting would stay
            with connection.cursor() as cursor:
                cursor.execute("SELECT set_config('statement_timeout', %s, true)", [before])
    except OperationalError as error:
        if getattr(error.__cause__, "sqlstate", None) == QUERY_CANCELED:
            raise TooSlow from error
        raise
