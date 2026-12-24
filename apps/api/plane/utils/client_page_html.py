# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A page's text, made safe for a client to read.

The team writes pages for each other, so the text can name people, link to work the client can't
see and hold pictures from anywhere. All of that is taken out each time a client reads the page.
Other texts that go to clients, such as a proposal, go through ``clean_for_client`` too.
"""

# Python imports
import posixpath
import re
from functools import partial
from urllib.parse import quote, unquote, urlsplit
from uuid import UUID

# Third party imports
import nh3
from bs4 import BeautifulSoup, SoupStrainer

# Django imports
from django.conf import settings
from django.db.models import Q

# Module imports
from plane.db.models import FileAsset, WorkspaceMember
from plane.utils.client_portal import _as_uuids, person_name, visible_client_items
from plane.utils.content_validator import ALLOWED_STYLE_PROPERTIES, ALLOWED_TAGS, ATTRIBUTES, SAFE_PROTOCOLS

# Where the editor's own emoji pictures come from
EMOJI_HOST = "https://cdn.jsdelivr.net/"
CLIENT_TAGS = ALLOWED_TAGS - {"mention-component", "img"}
PLAIN_COLOR = re.compile(r"[#\w\s(),.%-]*")
WORK_ITEM_KEY = re.compile(r"/browse/([^/]+)-(\d{1,9})")
WORK_ITEM_ID = re.compile(r"/projects/[^/]+/issues/([0-9a-f-]{36})", re.IGNORECASE)
PORTAL_REQUEST = re.compile(r"/portal/([^/]+)/requests/([0-9a-f-]{36})", re.IGNORECASE)


def _clean(html, tags):
    return nh3.clean(
        html,
        tags=tags,
        attributes=ATTRIBUTES,
        url_schemes=SAFE_PROTOCOLS,
        filter_style_properties=ALLOWED_STYLE_PROPERTIES,
    )


def _text_of(html, only=None):
    # Cleaned first: that ends comments and broken tags where a browser would
    html = _clean(html or "", ALLOWED_TAGS)
    return BeautifulSoup(html, "html.parser", parse_only=only and SoupStrainer(only))


def _own_pictures(page, soup):
    """Ids of the pictures in the text that were uploaded to this page."""
    ids = _as_uuids(tag.get("src") for tag in soup.find_all("image-component"))
    if not ids:
        return set()
    pictures = FileAsset.objects.filter(
        id__in=ids, page_id=page.id, workspace_id=page.workspace_id, is_uploaded=True, is_deleted=False
    )
    return {str(picture_id) for picture_id in pictures.values_list("id", flat=True)}


def page_file_ids(page):
    # Asked for each picture in a page, so the rest of a long text is skipped
    return _own_pictures(page, _text_of(page.description_html, only="image-component"))


def client_page_html(page, *, company_ids, slug):
    """The page as clients of these companies read it."""
    return clean_for_client(
        page.description_html,
        workspace_id=page.workspace_id,
        picture_ids=page_file_ids(page),
        link_to=partial(_portal_addresses, company_ids=company_ids, slug=slug),
    )


def clean_for_client(html, *, workspace_id, picture_ids=frozenset(), link_to=None) -> str:
    """Text the team wrote, as a client reads it.

    Only pictures with their id in ``picture_ids`` stay. ``link_to`` gets the paths of all links into the app and
    answers where the ones that stay lead to, by path. Without it, they all become plain text.
    """
    soup = _text_of(html)
    _name_people(soup, workspace_id)
    _close_links(soup, link_to)
    for tag in soup.find_all("image-component"):
        source = _as_uuids([tag.get("src")])
        if source and str(source[0]) in picture_ids:
            tag["src"] = str(source[0])
        else:
            tag.unwrap()
    _load_nothing_from_elsewhere(soup)
    return _clean(str(soup), CLIENT_TAGS)


def _name_people(soup, workspace_id):
    """Mentions of people become their names. Mentions of anything else show nothing to the team either."""
    mentions = soup.find_all("mention-component")
    ids = _as_uuids(tag.get("entity_identifier") for tag in mentions)
    names = {}
    if ids:
        # Also people who have left, but nobody from another workspace
        members = WorkspaceMember.all_objects.filter(workspace_id=workspace_id, member_id__in=ids)
        names = {row.member_id: person_name(row.member) for row in members.select_related("member")}
    for tag in mentions:
        if tag.get("entity_name", "user_mention") == "user_mention":
            [user_id] = _as_uuids([tag.get("entity_identifier")]) or [None]
            tag.insert_before(f"@{names.get(user_id) or 'someone'}")
        tag.unwrap()


def _app_hosts():
    urls = (settings.WEB_URL, settings.APP_BASE_URL, *settings.PREVIOUS_WEB_URLS)
    return {urlsplit(url).hostname for url in urls if url}


def _path_in_app(href, hosts):
    """Where in the app a browser would go with this link. None when it leaves the app."""
    try:
        parts = urlsplit(href.strip().replace("\\", "/"))
        host = (parts.hostname or "").rstrip(".")
    except ValueError:
        return ""
    if parts.scheme not in ("", "http", "https") or (host and host not in hosts):
        return None
    path = unquote(parts.path).replace("\\", "/")
    return posixpath.normpath(f"/{path.lstrip('/')}")


def _close_links(soup, link_to):
    """Links into the app become plain text, except to public pages and where ``link_to`` says."""
    hosts, inside = _app_hosts(), []
    for tag in soup.find_all("a"):
        path = _path_in_app(tag.get("href", ""), hosts)
        if path is not None and not path.startswith("/spaces/"):
            inside.append((tag, path))
    addresses = link_to({path for _, path in inside}) if inside and link_to else {}
    for tag, path in inside:
        if path in addresses:
            tag["href"] = addresses[path]
        else:
            tag.unwrap()


def _portal_addresses(paths, *, company_ids, slug) -> dict:
    """Where links to the portal and to the client's own requests lead."""
    portal, found, work_items = f"/portal/{slug}", {}, {}
    for path in paths:
        if work_item := _work_item_of(path, slug):
            work_items[path] = work_item
        elif path == portal or path.startswith(f"{portal}/"):
            # Only the path: a link copied from "View as client" names a client behind it
            found[path] = quote(path)
    requests = _requests_of(set(work_items.values()), company_ids, slug)
    for path, work_item in work_items.items():
        if work_item in requests:
            found[path] = f"{portal}/requests/{requests[work_item]}"
    return found


def _work_item_of(path, slug):
    """What a link to a work item names: its id, its id in the portal, or its project's key and its number."""
    if (match := PORTAL_REQUEST.fullmatch(path)) and match[1] == slug:
        return next(iter(_as_uuids([match[2]])), None)
    if not path.startswith(f"/{slug}/"):
        return None
    path = path.removeprefix(f"/{slug}")
    if match := WORK_ITEM_KEY.fullmatch(path):
        return match[1].upper(), int(match[2])
    if match := WORK_ITEM_ID.fullmatch(path):
        return next(iter(_as_uuids([match[1]])), None)
    return None


def _requests_of(work_items, company_ids, slug):
    """The portal's own id of each of these work items the client can see, by every name it has."""
    if not work_items:
        return {}
    ids = [work_item for work_item in work_items if isinstance(work_item, UUID)]
    numbers = [work_item[1] for work_item in work_items if isinstance(work_item, tuple)]
    items = visible_client_items(company_ids).filter(workspace__slug=slug)
    named = Q(issue_id__in=ids) | Q(id__in=ids) | Q(issue__sequence_id__in=numbers)
    rows = items.filter(named).values_list("id", "issue_id", "issue__project__identifier", "issue__sequence_id")
    requests = {}
    for item_id, issue_id, identifier, number in rows:
        requests[item_id] = requests[issue_id] = requests[(identifier.upper(), number)] = item_id
    return requests


def _load_nothing_from_elsewhere(soup):
    """Another host would learn when the client reads the page."""
    for tag in soup.find_all(True):
        if not tag.get("data-emoji-url", EMOJI_HOST).startswith(EMOJI_HOST):
            del tag["data-emoji-url"]
        # The editor writes these into a style as they are
        for name in ("background", "textcolor", "textColor"):
            if name in tag.attrs and not PLAIN_COLOR.fullmatch(tag[name]) or "url(" in tag.get(name, "").lower():
                del tag[name]
