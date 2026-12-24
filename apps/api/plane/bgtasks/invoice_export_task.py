# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The zip for a bookkeeper, made in the background, and deleted after a week."""

# Third party imports
from celery import shared_task

# Module imports
from plane.db.models import ExportState, InvoiceExport


@shared_task
def make_invoice_export(export_id):
    from plane.utils.invoice_export import finish_export

    export = InvoiceExport.objects.filter(pk=export_id, state=ExportState.MAKING).select_related("workspace").first()
    if export:
        finish_export(export)


@shared_task
def delete_old_invoice_exports():
    from plane.utils.invoice_export import clean_up_exports

    clean_up_exports()
