# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Proposals for the client: one of them with the link from the email, and all of theirs in the portal.

They work with Sales off, because what was sent can still be read and answered.
"""

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

# Module imports
from plane.app.views.base import BaseAPIView
from plane.app.views.deal.base import ChecksInput
from plane.app.views.plain_errors import PlainErrors
from plane.app.views.portal.client import PortalBaseView
from plane.authentication.rate_limit import AuthenticationThrottle
from plane.bgtasks.proposal_task import document_of, proposal_code_email
from plane.db.models import AnswerKind
from plane.throttles.proposal import LINK_HEADER, ProposalLinkThrottle
from plane.utils import proposal_answers
from plane.utils.api import asked_page
from plane.utils.budget_periods import today_in
from plane.utils.deal_rules import DealError
from plane.utils.documents import DocumentError, document_response
from plane.utils.email_codes import CodeError, EmailCode, TooMany
from plane.utils.ip_address import get_client_ip
from plane.utils.portal_proposals import (
    Reader,
    ask_again,
    client_proposal_data,
    client_row,
    linked_proposal,
    mark_opened,
    newest_of,
    readable_proposals,
    visible_proposals,
)

GONE = "This link doesn't work anymore. Ask the person who sent it for a new one."
ADDRESS = "Type your email address."
WHAT = "Say if you accept it, decline it or want changes."


def texts(message, *kinds):
    return dict.fromkeys(kinds, message)


class EmailSerializer(serializers.Serializer):
    email = serializers.EmailField(
        max_length=255, error_messages=texts(ADDRESS, "required", "null", "blank", "invalid", "max_length")
    )


class AnswerSerializer(serializers.Serializer):
    """What was left empty is said later: first comes whether there's still something to answer."""

    SHORT = "Use up to 255 letters."

    version = serializers.IntegerField(error_messages=texts("Reload the page and try again.", "required", "invalid"))
    answer = serializers.ChoiceField(
        choices=AnswerKind.choices, error_messages=texts(WHAT, "required", "null", "blank", "invalid_choice")
    )
    name = serializers.CharField(max_length=255, required=False, allow_blank=True, error_messages={"max_length": SHORT})
    signature = serializers.CharField(
        max_length=255, required=False, allow_blank=True, error_messages={"max_length": SHORT}
    )
    agreed = serializers.BooleanField(required=False)
    note = serializers.CharField(
        max_length=5000, required=False, allow_blank=True, error_messages={"max_length": "Use up to 5,000 letters."}
    )
    email = serializers.CharField(max_length=255, required=False, allow_blank=True)
    code = serializers.CharField(max_length=50, required=False, allow_blank=True)


class ClientProposalViews(ChecksInput, PlainErrors):
    """What the page of a proposal asks for. Who's asking decides how the proposal is found."""

    in_portal = False

    def found(self):
        """The version that was asked for."""
        raise NotImplementedError

    def get_proposal(self):
        """The version to show, and if it's another one than was asked for."""
        asked = self.found()
        newest = newest_of(asked)
        return newest, newest.pk != asked.pk

    def reader_of(self, proposal):
        """Nobody, for someone who isn't signed in."""
        user = self.request.user
        return Reader(proposal, user, getattr(self, "is_preview", False)) if user.is_authenticated else None

    def throttled(self, request, wait):
        raise DealError("That's a lot at once. Wait a minute and try again.", code="too_many", status=429)

    def page(self):
        proposal, is_newer = self.get_proposal()
        reader = self.reader_of(proposal)
        return Response(client_proposal_data(proposal, reader, is_newer_than_link=is_newer, in_portal=self.in_portal))

    def opened(self):
        mark_opened(self.get_proposal()[0], self.request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def ask_again(self):
        ask_again(self.get_proposal()[0])
        return Response(status=status.HTTP_204_NO_CONTENT)

    def pdf_of(self, proposal):
        return document_of(proposal)

    def pdf(self):
        proposal, _ = self.get_proposal()
        try:
            document = self.pdf_of(proposal)
            return document_response(document, inline=bool(self.request.query_params.get("inline")))
        except DocumentError:
            raise DealError(proposal_answers.NOT_READY, status=503)

    def answer(self):
        proposal, _ = self.get_proposal()
        data = self.checked(AnswerSerializer)
        email, code = data.pop("email", ""), data.pop("code", "")
        words = proposal_answers.Words(kind=data.pop("answer"), **data)
        # Before anything about the person: a closed proposal has nothing to prove
        proposal_answers.check_state(proposal, words.version)
        proposal_answers.check_words(proposal, words)
        recipient, prove = self.who_answers(proposal, email, code)
        visitor = proposal_answers.Visitor(
            get_client_ip(self.request), self.request.META.get("HTTP_USER_AGENT", "").replace("\x00", "")
        )
        proposal_answers.answer(proposal, words, recipient, visitor, prove=prove)
        return self.page()

    def who_answers(self, proposal, email, code):
        """The one it was sent to, and how to be sure of that."""
        raise NotImplementedError


# By link
class ProposalLinkBaseView(ClientProposalViews, BaseAPIView):
    """Whoever has the link reads this one proposal. The link is in a header, so no log of addresses keeps it."""

    permission_classes = [AllowAny]
    throttle_classes = [ProposalLinkThrottle]

    def found(self):
        proposal = linked_proposal(self.kwargs["slug"], self.request.headers.get(LINK_HEADER))
        if proposal is None:
            raise NotFound(GONE)
        return proposal

    def code_for(self, proposal, recipient):
        return EmailCode(f"proposal:{proposal.id}", recipient.email, get_client_ip(self.request))

    def who_answers(self, proposal, email, code):
        reader = self.reader_of(proposal)
        signed_in = reader and reader.recipient
        # Someone else can type their own address on this computer
        if signed_in and email.strip().lower() in ("", signed_in.email):
            return signed_in, lambda: None
        email = self.checked(EmailSerializer, data={"email": email})["email"]
        recipient = proposal_answers.recipient_with(proposal, email)

        def prove():
            if not code.strip():
                raise DealError("We'll send you a code to confirm your address.", code="code_needed")
            try:
                self.code_for(proposal, recipient).check("".join(code.split()))
            except CodeError as error:
                raise code_refused(error)

        return recipient, prove

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"], response["X-Robots-Tag"] = "private, no-store", "noindex, nofollow"
        return response


def code_refused(error) -> DealError:
    return DealError(str(error), field="code", status=429 if isinstance(error, TooMany) else 400)


class ProposalLinkEndpoint(ProposalLinkBaseView):
    def get(self, request, slug):
        return self.page()


class ProposalLinkOpenedEndpoint(ProposalLinkBaseView):
    def post(self, request, slug):
        return self.opened()


class ProposalLinkAskAgainEndpoint(ProposalLinkBaseView):
    def post(self, request, slug):
        return self.ask_again()


class ProposalLinkPdfEndpoint(ProposalLinkBaseView):
    """The PDF as it was sent. The signed copy has an address on it, and a link can end up with anyone."""

    def get(self, request, slug):
        return self.pdf()


class ProposalLinkAnswerEndpoint(ProposalLinkBaseView):
    throttle_classes = [ProposalLinkThrottle, AuthenticationThrottle]

    def post(self, request, slug):
        return self.answer()


class ProposalLinkCodeEndpoint(ProposalLinkBaseView):
    throttle_classes = [ProposalLinkThrottle, AuthenticationThrottle]

    def post(self, request, slug):
        """A code for someone it was sent to. It's good for one answer to this version."""
        proposal, _ = self.get_proposal()
        proposal_answers.check_state(proposal, proposal.version)
        recipient = proposal_answers.recipient_with(proposal, self.checked(EmailSerializer)["email"])
        proposal_answers.check_person(proposal, recipient)
        try:
            code = self.code_for(proposal, recipient).issue()
        except TooMany as error:
            raise code_refused(error)
        proposal_code_email.delay(str(recipient.id), code)
        return Response(status=status.HTTP_204_NO_CONTENT)


# In the portal
class PortalProposalBaseView(ClientProposalViews, PortalBaseView):
    in_portal = True

    @property
    def readable(self):
        return readable_proposals(self.companies, self.contacts, self.is_preview)

    def found(self):
        proposal = self.readable.filter(pk=self.kwargs["proposal_id"]).first()
        if proposal is None:
            raise NotFound("Proposal not found")
        return proposal

    def get_proposal(self):
        proposal, is_newer = super().get_proposal()
        # The next version can have gone to other people
        if is_newer and not self.readable.filter(pk=proposal.pk).exists():
            raise NotFound("Proposal not found")
        return proposal, is_newer

    def who_answers(self, proposal, email, code):
        return self.reader_of(proposal).recipient, lambda: None


class PortalProposalsEndpoint(PortalProposalBaseView):
    def get(self, request, slug):
        proposals = visible_proposals(self.companies, self.contacts, self.is_preview).order_by("-sent_at", "-id")
        page, today = proposals[asked_page(request)], today_in(self.workspace)
        rows = [client_row(proposal, self.reader_of(proposal), today) for proposal in page]
        return Response({"results": rows, "total": proposals.count()})


class PortalProposalEndpoint(PortalProposalBaseView):
    def get(self, request, slug, proposal_id):
        return self.page()


class PortalProposalOpenedEndpoint(PortalProposalBaseView):
    def post(self, request, slug, proposal_id):
        return self.opened()


class PortalProposalAnswerEndpoint(PortalProposalBaseView):
    def post(self, request, slug, proposal_id):
        return self.answer()


class PortalProposalAskAgainEndpoint(PortalProposalBaseView):
    def post(self, request, slug, proposal_id):
        return self.ask_again()


class PortalProposalPdfEndpoint(PortalProposalBaseView):
    def get(self, request, slug, proposal_id):
        return self.pdf()
