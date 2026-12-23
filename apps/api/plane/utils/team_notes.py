# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the team writes down about a deal or a client, with mentions and files. Clients never get any of it."""

# Python imports
from collections import defaultdict

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Third party imports
from bs4 import BeautifulSoup
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.db.models import FileAsset, TeamNote
from plane.db.models.team_note import TEAM_NOTE_FILE
from plane.utils.api import person_data
from plane.utils.client_portal import MAX_FILES, person_name
from plane.utils.clients import clients_for, readers_of
from plane.utils.content_validator import validate_html_content
from plane.utils.deal_rules import DealError, people_with_money, sees_amounts, team_of
from plane.utils.deal_steps import DealTeam
from plane.utils.deals import add_people
from plane.utils.modules import module_on
from plane.utils.notify import notify

LONGEST = 60_000
# Pictures would go through the general file address, which the whole team can open
PICTURES = ("img", "image-component")


def notes_for(money):
    """The notes someone can read: of deals they can open, and of clients they see when they may see money."""
    found = Q(deal__in=money.deals())
    if money.sees_some and module_on(money.slug, "clients"):
        found |= Q(deal__isnull=True, client__in=clients_for(money.user, money.slug))
    return TeamNote.objects.filter(found, workspace__slug=money.slug)


def files_of(note_ids):
    return FileAsset.objects.filter(
        entity_type=TEAM_NOTE_FILE, entity_identifier__in=[str(note_id) for note_id in note_ids], is_deleted=False
    ).order_by("created_at")


class NoteRows:
    """Notes as they're shown, in two queries however many there are."""

    def __init__(self, money):
        self.money = money

    def by_id(self, notes) -> dict:
        notes = list(notes.select_related("author__avatar_asset", "deal"))
        files = defaultdict(list)
        for file in files_of(note.id for note in notes):
            files[file.entity_identifier].append(
                {"id": str(file.id), "name": file.attributes.get("name", ""), "size": int(file.size)}
            )
        return {note.id: self.row(note, files[str(note.id)]) for note in notes}

    def row(self, note, files):
        is_mine = note.author_id == self.money.user.id
        return {
            "id": str(note.id),
            "kind": "note",
            "at": note.created_at,
            "by": person_data(note.author),
            "note": {
                "id": str(note.id),
                "html": note.html,
                "files": files,
                "is_edited": note.edited_at is not None,
                "can_edit": is_mine,
                "can_delete": is_mine or self.money.is_admin,
                "deal": {"id": str(note.deal_id), "name": note.deal.name} if note.deal else None,
            },
        }


@transaction.atomic
def save_note(note, *, money, data) -> None:
    """Write or change a note, and tell the people it mentions for the first time.

    ``data`` has what was sent of ``html``, ``file_ids`` (the whole list) and ``add_ids``. When someone who
    can't open the note is mentioned, it's only saved once ``add_ids`` says who gets added to the deal.
    """
    is_new = note._state.adding
    if not is_new:
        # Held, so it isn't written back after someone deleted it
        TeamNote.objects.select_for_update(of=("self",)).get(pk=note.pk)
        note.refresh_from_db()
    before = set(_mentioned(note.html))
    if "html" in data or is_new:
        note.html, note.text = _clean(data.get("html") or "")
    if not is_new:
        note.edited_at = timezone.now()
    new_ids = [user_id for user_id in _mentioned(note.html) if user_id not in before]
    told = _who_hears(note, new_ids, money=money, add_ids=data.get("add_ids"))
    files = _hold_files(note, data["file_ids"], by=money.user) if "file_ids" in data else None
    if not note.text and not (files or (files is None and not is_new and files_of([note.id]).exists())):
        raise DealError("Write something first.", field="html")
    note.save()
    if files is not None:
        _close_files(files_of([note.id]).exclude(pk__in=[file.pk for file in files]))
        FileAsset.objects.filter(pk__in=[file.pk for file in files]).update(entity_identifier=str(note.id))
    _tell(note, told, by=money.user)


@transaction.atomic
def delete_note(note) -> None:
    _close_files(files_of([note.id]))
    note.delete()


def _clean(html):
    """The HTML without anything that runs or loads, and its words."""
    if len(html) > LONGEST:
        raise DealError("This note is too long. Split it in two, or add it as a file.", field="html")
    is_valid, _, clean = validate_html_content(html)
    if not is_valid:
        raise DealError("We couldn't read this note. Try again without the formatting.", field="html")
    soup = BeautifulSoup(clean or "", "html.parser")
    for picture in soup.find_all(PICTURES):
        picture.decompose()
    words = " ".join(soup.get_text(" ").split())
    # A note can be no more than someone's name
    return str(soup), words or ("@" if soup.find("mention-component") else "")


def _mentioned(html) -> list[str]:
    tags = BeautifulSoup(html, "html.parser").find_all("mention-component", attrs={"entity_name": "user_mention"})
    return list(dict.fromkeys(tag.get("entity_identifier", "").lower() for tag in tags))


def _who_hears(note, user_ids, *, money, add_ids):
    """The people behind these mentions who can open the note, after adding who was asked for to the deal."""
    if not user_ids:
        return []
    team = team_of(note.workspace).select_related("member").order_by("member__first_name", "member__last_name")
    # Anyone else is left out, whatever the id: they aren't on the team
    members = [member for member in team if str(member.member_id) in user_ids]
    opens = _openers(note, members)
    missing = [member for member in members if member.member_id not in opens]
    can_add = note.deal is not None and money.changes_deal(note.deal)
    if missing and add_ids is None:
        names = [person_name(member.member) for member in missing]
        listed = " and ".join(filter(None, [", ".join(names[:-1]), names[-1]]))
        raise DealError(
            f"{listed} can't open {'this deal' if note.deal else 'the notes about this client'}.",
            code="cant_see",
            status=409,
            people=[
                {
                    "id": str(member.member_id),
                    "name": person_name(member.member),
                    "can_be_added": can_add and sees_amounts(member),
                }
                for member in missing
            ],
        )
    added = [member.member_id for member in missing if member.member_id in (add_ids or ())]
    if added:
        if not can_add:
            raise PermissionDenied("Only the owner of this deal and admins can add people to it.")
        add_people(note.deal, people_with_money(note.workspace, added, field="add_ids"), by=money.user)
    return [member.member for member in members if member.member_id in opens or member.member_id in added]


def _openers(note, members) -> set:
    if note.deal:
        team = DealTeam(note.workspace)
        return {member.member_id for member in members if team.opens(member.member, note.deal)}
    with_money = [member.member_id for member in members if sees_amounts(member)]
    return readers_of(note.client, with_money)


def _hold_files(note, file_ids, *, by):
    """These files, held so no other note takes them. They're new ones of whoever writes, or on this note already."""
    if len(set(file_ids)) > MAX_FILES:
        raise DealError(f"A note takes up to {MAX_FILES} files.", field="file_ids")
    files = FileAsset.objects.select_for_update(of=("self",)).filter(
        pk__in=file_ids, workspace=note.workspace, entity_type=TEAM_NOTE_FILE, is_uploaded=True, is_deleted=False
    )
    files = [
        file
        for file in files.order_by("pk")
        if file.entity_identifier == str(note.id) or (not file.entity_identifier and file.created_by_id == by.id)
    ]
    if len(files) != len(set(file_ids)):
        raise DealError("We couldn't find one of these files. Upload it again.", field="file_ids")
    return files


def _close_files(files):
    files.update(is_deleted=True, deleted_at=timezone.now())


def _tell(note, people, *, by):
    about = note.deal or note.client
    title = f"{person_name(by)} mentioned you in a note about {about.name}"
    path = f"deals/{note.deal_id}" if note.deal else f"clients/{note.client_id}"
    notify(
        people,
        workspace=note.workspace,
        module="sales" if note.deal else "clients",
        record=about,
        text_key="team_notes.notify.mention",
        params={"actor": person_name(by), "record": about.name},
        url=f"/{note.workspace.slug}/{path}",
        actor=by,
        email={"subject": title, "heading": title, "body": "Only your team can read it.", "button": "Open the note"},
    )
