from django.db import migrations
from django.db.models import OuterRef, Subquery

BATCH = 1000


def set_workspace(apps, schema_editor):
    """Give every contact the workspace of their company. ``_base_manager`` includes removed ones."""
    contacts = apps.get_model("db", "ClientContact")._base_manager
    companies = apps.get_model("db", "ClientCompany")._base_manager
    workspace = companies.filter(pk=OuterRef("company_id")).values("workspace_id")[:1]
    missing = contacts.filter(workspace__isnull=True, company__isnull=False).order_by("pk")
    while ids := list(missing.values_list("pk", flat=True)[:BATCH]):
        contacts.filter(pk__in=ids).update(workspace_id=Subquery(workspace))


class Migration(migrations.Migration):
    # Each batch is saved by itself, so nobody waits for the whole table
    atomic = False

    dependencies = [
        ("db", "0147_sales_a_records"),
    ]

    operations = [
        migrations.RunPython(set_workspace, migrations.RunPython.noop),
    ]
