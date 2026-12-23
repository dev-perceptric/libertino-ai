# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What invoices say about deleting a client."""

# Module imports
from plane.db.models import ClientCompany
from plane.utils.closing import CloseCheck


class ClientInvoices(CloseCheck):
    """What was sent has to stay, and a draft has work on it that someone still wants to bill."""

    key = "invoices"
    records = (ClientCompany,)
    blocks_delete = True
    asks_on_close = False

    def count(self, record, reader=None):
        return record.invoices.count()
