# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's collected for a question: only what the person, or the client who'll read the answer, can open."""

# Module imports
from plane.utils.ai.text import mask, plain
from plane.utils.client_portal import item_detail_data


def words(html):
    """Text someone wrote, as plain words without bank details."""
    return mask(plain(html))


def client_view(item, slug):
    """A work item as its client sees it in the portal, in words."""
    data = item_detail_data(item, slug)
    return {
        "work_item": mask(data["name"]),
        "status": data["status"],
        "due_date": data["due_date"].isoformat() if data["due_date"] else None,
        "answers": [
            {"question": mask(answer["label"]), "answer": mask(str(answer["value"]))}
            for answer in data["answers"]
            if answer["type"] != "file" and answer["value"]
        ],
        "reviews": [
            {
                "version": review["version"],
                "note": mask(review["note"]),
                "decision": review["decision"] or "waiting for the client",
                "client_said": mask(review["comment"]),
            }
            for review in data["rounds"]
        ],
        "conversation": [
            {
                "from": "team" if comment["is_team"] else "client",
                "name": comment["author"],
                "text": words(comment["html"]),
            }
            for comment in data["comments"]
        ],
    }
