# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The email a client gets when the team answers on a page that's shared with them."""

# Third party imports
from celery import shared_task

# Module imports
from plane.bgtasks.client_portal_task import _send
from plane.db.models import PageShareComment
from plane.utils.client_portal import person_name
from plane.utils.exception_logger import log_exception


@shared_task
def team_replied_on_document(comment_id):
    # plane.utils.shared_pages starts this task, so it can't be imported before it
    from plane.utils.shared_pages import people_to_answer, visible_shares

    try:
        comments = PageShareComment.objects.select_related("author", "share")
        comment = comments.filter(pk=comment_id, is_client=False).first()
        if comment is None:
            return
        # Checked again: sharing can have stopped while this waited
        share = (
            visible_shares([comment.share.company_id])
            .select_related("page", "workspace")
            .filter(pk=comment.share_id)
            .first()
        )
        if share is None:
            return
        _send(
            people_to_answer(share),
            share.workspace,
            path=f"/portal/{share.workspace.slug}/documents/{share.id}/",
            subject=f"New reply: {share.page.name}",
            heading=f"{person_name(comment.author)} replied on {share.page.name}",
            body="Here's what they wrote:",
            quote=comment.text,
            button="Open the document",
        )
    except Exception as e:
        log_exception(e)
