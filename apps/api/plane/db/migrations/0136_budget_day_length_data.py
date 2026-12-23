# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.db import migrations
from django.db.models import OuterRef, Subquery


def copy_from_the_workspace(apps, schema_editor):
    """Budgets that exist keep the day length they were counted with until now."""
    Budget = apps.get_model("db", "Budget")
    Workspace = apps.get_model("db", "Workspace")
    days = Workspace.objects.filter(pk=OuterRef("workspace_id")).values("hours_per_day")[:1]
    Budget.objects.update(hours_per_day=Subquery(days))


class Migration(migrations.Migration):
    dependencies = [("db", "0135_budget_day_length")]

    operations = [migrations.RunPython(copy_from_the_workspace, migrations.RunPython.noop)]
