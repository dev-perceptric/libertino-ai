# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who a work item can be shared with. The same rules for one work item and for many at once."""

# Django imports
from django.db import IntegrityError, transaction

# Module imports
from plane.db.models import ClientWorkItem, IssueComment, IssueSubscriber, ReviewRound
from plane.utils.client_portal import client_items, companies_for_project


class SharingRefused(Exception):
    def __init__(self, reason, message):
        super().__init__(message)
        self.reason = reason


def check_not_shared(item):
    """Whether sharing can stop. ``item`` is the work item's client row, if there is one."""
    if item and item.is_request:
        raise SharingRefused("client_request", "The client sent this request, so they always see it.")


def pick_company(item, companies, linked_ids, company_id=None):
    """The client to share with.

    ``companies`` are the clients that can be picked, by id. ``linked_ids`` also has those who are archived.
    Without a choice it's the client the work item had, or the only one there is.
    """
    company = companies.get(str(company_id))
    if company is None and item:
        company = companies.get(str(item.company_id))
    elif company is None and len(linked_ids) == 1:
        company = next(iter(companies.values()), None)
    if company is None:
        raise SharingRefused("pick_client", "Pick the client to share this with.")
    return company


def check_company(item, company, has_rounds, has_public_comments):
    """Whether the work item can be for this client. What one client wrote never reaches another."""
    if item is None or item.company_id == company.id:
        return
    if item.is_request:
        raise SharingRefused("client_request", "A client sent this request, so it can't move to another client.")
    if has_rounds:
        raise SharingRefused(
            "client_reviewed", "This client already reviewed the work, so it can't move to another client."
        )
    if has_public_comments:
        raise SharingRefused(
            "client_commented",
            "There are comments here that were for another client. Make them internal first, then share it.",
        )


def public_comments_on(issue_ids):
    return IssueComment.objects.filter(issue_id__in=issue_ids, access="EXTERNAL")


def close_comments(company):
    """What was said between the team and a client who leaves for good stays with the team, whoever is next."""
    items = ClientWorkItem.objects.filter(company=company)
    public_comments_on(items.values("issue_id")).update(access="INTERNAL")


def can_open_again(review, **shared_with):
    """Whether the client can get back a version that was taken back: they still see the work, and nothing newer."""
    item = ClientWorkItem.objects.filter(pk=review.client_item_id, is_shared=True, **shared_with)
    newer = ReviewRound.objects.filter(client_item=review.client_item_id, created_at__gt=review.created_at)
    return item.exists() and not newer.exists()


def bring_back_rounds(round_ids):
    """Open versions again that were taken back a moment ago. Returns the ones that were left alone."""
    left = []
    for review in ReviewRound.all_objects.filter(id__in=round_ids, deleted_at__isnull=False):
        if can_open_again(review):
            ReviewRound.all_objects.filter(pk=review.pk).update(deleted_at=None)
        else:
            left.append(review)
    return left


def share_work_item(issue, *, is_shared, company_id=None, user):
    """Share a work item with a client, or stop sharing it."""
    item = client_items().filter(issue=issue).first()
    if not is_shared:
        check_not_shared(item)
        if item:
            ReviewRound.objects.filter(client_item_id=item.id, decision="").delete()
            ClientWorkItem.objects.filter(pk=item.pk).update(is_shared=False)
        return

    companies = {str(company.id): company for company in companies_for_project(issue.project_id)}
    linked_ids = companies_for_project(issue.project_id, with_archived=True).values_list("id", flat=True)
    company = pick_company(item, companies, linked_ids, company_id)
    if item is None:
        if issue.is_draft or issue.archived_at:
            raise SharingRefused("archived", "Drafts and archived work items can't be shared.")
        try:
            with transaction.atomic():
                ClientWorkItem.objects.create(project_id=issue.project_id, issue=issue, company=company)
        except IntegrityError:
            # Someone else shared it a moment ago
            return
    else:
        if issue.project.archived_at and item.company_id != company.id:
            # Versions that were taken back when it closed are still for the client it has now
            raise SharingRefused("archived", "This project is closed. Open it again to pick another client.")
        check_company(item, company, bool(item.rounds.all()), public_comments_on([issue.id]).exists())
        ClientWorkItem.objects.filter(pk=item.pk).update(is_shared=True, company=company)
    subscribe(issue, user)


def subscribe(issue, user):
    """Whoever shares the work or sends a version hears what the client says about it."""
    IssueSubscriber.objects.get_or_create(issue=issue, project_id=issue.project_id, subscriber=user)
