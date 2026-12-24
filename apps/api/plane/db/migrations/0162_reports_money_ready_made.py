from django.db import migrations


def name_ready_made(apps, schema_editor):
    """The dashboard that came with each workspace gets its key. It had no owner and no name until now."""
    dashboards = apps.get_model("db", "Dashboard")._base_manager
    dashboards.filter(owner__isnull=True, name="", ready_made="").update(ready_made="agency")


class Migration(migrations.Migration):
    dependencies = [
        ("db", "0161_reports_money_records"),
    ]

    operations = [
        migrations.RunPython(name_ready_made, migrations.RunPython.noop),
    ]
