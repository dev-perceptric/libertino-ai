# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.db import migrations
from django.db.models import F


def bill_what_was_worked(apps, schema_editor):
    """Time from before budgets is billed in full. What isn't billable already has zero."""
    TimeEntry = apps.get_model("db", "TimeEntry")
    TimeEntry.objects.filter(is_billable=True).update(billable_minutes=F("minutes"))


class Migration(migrations.Migration):
    dependencies = [("db", "0133_budgets")]

    operations = [migrations.RunPython(bill_what_was_worked, migrations.RunPython.noop)]
