from django.db import migrations
from django.db.models import F


def set_invited_at(apps, schema_editor):
    """Until now everyone on a client's list was invited, so they all keep their portal.

    ``_base_manager`` includes removed contacts, so one who's brought back works as before.
    """
    ClientContact = apps.get_model("db", "ClientContact")
    ClientContact._base_manager.filter(invited_at__isnull=True).update(invited_at=F("created_at"))


class Migration(migrations.Migration):
    dependencies = [
        ("db", "0138_docs_documents"),
    ]

    operations = [
        migrations.RunPython(set_invited_at, migrations.RunPython.noop),
    ]
