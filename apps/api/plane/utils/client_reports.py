# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports for clients: who may make, change and publish them, and what happens then."""

# Module imports
from plane.db.models import ClientReport
from plane.utils.person_data import PersonData


class ClientReportData(PersonData):
    """Reports that were emailed to them."""

    key = "client_report"

    def rows(self, person):
        reports = ClientReport.all_objects.filter(workspace=person.workspace)
        for contact in person.contacts:
            yield from (
                (str(contact.id), report)
                for report in reports.filter(emailed__contains=[str(contact.id)]).select_related("client")
            )

    def collect(self, person):
        return [
            {
                "client": report.client.name,
                "first_day": report.first_day,
                "last_day": report.last_day,
                "sent_at": report.published_at,
            }
            for _, report in self.rows(person)
        ]

    def erase(self, person):
        for contact_id, report in self.rows(person):
            left = [known for known in report.emailed if known != contact_id]
            ClientReport.all_objects.filter(pk=report.pk).update(emailed=left)
