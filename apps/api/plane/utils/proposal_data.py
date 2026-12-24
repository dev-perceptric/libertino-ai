# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What proposals keep about people at clients. See ``plane.utils.person_data``."""

# Django imports
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.db.models import ProposalAnswer, ProposalRecipient
from plane.utils.person_data import PersonData


class ProposalData(PersonData):
    """An answer is part of what was agreed, so it stays. Everyone else a proposal went to can be forgotten."""

    key = "proposal"

    def _theirs(self, model, person):
        is_theirs = Q(contact__in=person.contacts) | Q(email__iexact=person.email)
        return model.all_objects.filter(is_theirs, proposal__workspace=person.workspace)

    def collect(self, person):
        sent = self._theirs(ProposalRecipient, person).select_related("proposal").order_by("created_at")
        answers = {row.proposal_id: row for row in self._theirs(ProposalAnswer, person).select_related("proposal")}
        rows = [
            {
                "title": row.proposal.title,
                "number": row.proposal.number,
                "version": row.proposal.version,
                "name": row.name,
                "email": row.email,
                "sent_at": row.created_at,
                "answer": self._answer(answers.pop(row.proposal_id, None)),
            }
            for row in sent
        ]
        # Someone can say yes on the phone to what was sent to a colleague
        rows += [
            {
                "title": row.proposal.title,
                "number": row.proposal.number,
                "version": row.proposal.version,
                "name": row.name,
                "email": row.email,
                "sent_at": None,
                "answer": self._answer(row),
            }
            for row in answers.values()
        ]
        return rows

    @staticmethod
    def _answer(answer):
        return answer and {
            "answer": str(answer.answer),
            "name": answer.name,
            "signature": answer.signature,
            "note": answer.note,
            "ip_address": answer.ip_address,
            "browser": answer.browser,
            "answered_at": answer.answered_at,
        }

    def erase(self, person):
        answered = self._theirs(ProposalAnswer, person).values("proposal_id")
        rows = self._theirs(ProposalRecipient, person).exclude(proposal__in=answered)
        rows.update(name="", email="", contact=None, updated_at=timezone.now())

    def stays(self, person):
        return self._theirs(ProposalAnswer, person).count()
