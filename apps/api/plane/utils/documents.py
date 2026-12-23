# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""One way to turn data into a PDF with the workspace's look, and to keep it exactly as it was sent.

The live app draws the PDF. A template is a file there, in ``apps/live/src/lib/documents``.
"""

# Python imports
import hashlib
import json
from io import BytesIO
from uuid import uuid4

# Third party imports
import requests
from boto3.exceptions import Boto3Error
from botocore.exceptions import BotoCoreError

# Django imports
from django.conf import settings
from django.core.cache import cache
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.db.models import Max
from django.http import HttpResponse
from django.utils.http import content_disposition_header

# Module imports
from plane.db.models import DocumentStyle, FileAsset, SentDocument
from plane.db.models.document import SENT_DOCUMENT_ENTITY
from plane.settings.storage import S3Storage
from plane.utils.client_portal import DEFAULT_ACCENT_COLOR, person_name, portal_settings_data
from plane.utils.exception_logger import log_exception
from plane.utils.path_validator import sanitize_filename
from plane.utils.url import normalize_url_path

LIVE_TIMEOUT = 30
LOGO_CACHE_SECONDS = 30 * 24 * 60 * 60

NOT_SET_UP = "PDFs aren't set up on this server yet. Ask whoever runs it to set LIVE_BASE_URL."
TRY_AGAIN = "We couldn't make the PDF just now. Try again in a minute."
TOO_LONG = "This document is too long for one PDF. Split it in two and try again."
BAD_LOGO = "We couldn't read your logo. Upload it again in the general settings."
NOT_SAVED = "We couldn't save the PDF. Try again in a minute."
NOT_OPENED = "We couldn't open the PDF just now. Try again in a minute."
CHANGED = "This file no longer matches what was sent, so we can't show it."


class DocumentError(Exception):
    """Why there's no PDF. The text can be shown to a person."""


def logo_asset(workspace):
    """The logo that was uploaded. One saved as a web address counts as none: we don't fetch addresses."""
    asset = workspace.logo_asset
    is_logo = asset and asset.is_uploaded and asset.entity_type == FileAsset.EntityTypeContext.WORKSPACE_LOGO
    return asset if is_logo else None


def saved_style(workspace):
    return DocumentStyle.objects.filter(workspace=workspace).first() or DocumentStyle()


def document_style(workspace, changes=None):
    """The look of the workspace's documents, starting from the client portal. ``changes`` are unsaved values."""
    row, portal, logo = saved_style(workspace), portal_settings_data(workspace), logo_asset(workspace)
    for field, value in (changes or {}).items():
        setattr(row, field, value)
    return {
        "name": portal["name"],
        "logo_url": logo.asset_url if logo else None,
        "accent_color": row.accent_color or portal["accent_color"] or DEFAULT_ACCENT_COLOR,
        "font": row.font,
        "page_size": row.page_size,
        "footer": row.footer,
    }


def _ask_live(path, body, content_type):
    if not settings.LIVE_URL:
        raise DocumentError(NOT_SET_UP)
    try:
        return requests.post(
            normalize_url_path(f"{settings.LIVE_URL}/documents/{path}"),
            data=body,
            headers={"live-server-secret-key": settings.LIVE_SERVER_SECRET_KEY, "Content-Type": content_type},
            timeout=LIVE_TIMEOUT,
        )
    except requests.RequestException as e:
        log_exception(e)
        raise DocumentError(TRY_AGAIN)


def _answer_data(response):
    try:
        data = response.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _small_logo(workspace):
    """The logo as a small picture inside the document, or an empty text without one."""
    asset = logo_asset(workspace)
    if asset is None:
        return ""
    # An uploaded picture never changes, a new logo is a new asset
    key = f"document-logo:{asset.id}"
    logo = cache.get(key)
    if logo:
        return logo
    picture = S3Storage().read_file(asset.asset.name)
    if not picture:
        raise DocumentError(BAD_LOGO)
    response = _ask_live("logo/", picture, "application/octet-stream")
    if response.status_code >= 500:
        raise DocumentError(TRY_AGAIN)
    logo = _answer_data(response).get("logo")
    if response.status_code != 200 or not logo:
        raise DocumentError(BAD_LOGO)
    cache.set(key, logo, LOGO_CACHE_SECONDS)
    return logo


def _full_style(workspace, style=None):
    style = style or document_style(workspace)
    return style if "logo" in style else {**style, "logo": _small_logo(workspace)}


def _plain(data):
    """The data as it's kept and drawn. Amounts and dates become text, so nothing is rounded on the way."""
    return json.loads(json.dumps(data, cls=DjangoJSONEncoder))


def render_pdf(workspace, template, data, *, language="en", style=None):
    """Draw a document and return the PDF. ``style`` replaces the workspace's look, as in a preview.

    It can take up to half a minute, so don't call it while you hold a lock others wait for.
    """
    look = {key: value for key, value in _full_style(workspace, style).items() if key != "logo_url"}
    body = json.dumps({"template": template, "language": language, "style": look, "data": _plain(data)})
    response = _ask_live("", body.encode(), "application/json")
    if response.status_code == 200 and response.content.startswith(b"%PDF"):
        return response.content
    answer = _answer_data(response)
    if answer.get("error") == "unsupported_characters":
        letters = " ".join(str(answer.get("characters") or "")[:20])
        raise DocumentError(f"The PDF can't show these letters: {letters}. Change them and try again.")
    if response.status_code == 413 or answer.get("error") == "too_long":
        raise DocumentError(TOO_LONG)
    log_exception(Exception(f"The live app answered {response.status_code} for a {template} document"))
    raise DocumentError(TRY_AGAIN)


def _clean_filename(filename):
    name = sanitize_filename(str(filename or "").replace("/", "-").replace("\\", "-")) or "document.pdf"
    if len(name) <= 255:
        return name
    stem, dot, ending = name.rpartition(".")
    return f"{stem[: 254 - len(ending)]}.{ending}" if dot and len(ending) < 10 else name[:255]


def _remove_upload(storage, name):
    try:
        storage.delete_files([name])
    except Exception as e:
        log_exception(e)


def store_document(record, *, template, data, filename, sent_by, language="en"):
    """Draw a document about ``record`` and keep it with its data and look. Sending again makes a new version.

    ``record`` needs a ``workspace``. ``sent_by`` is None for what goes out by itself. When your own
    transaction rolls back after this, one file stays in storage that nothing points to. Drawing takes
    seconds, so do it before you lock anything.
    """
    workspace, data = record.workspace, _plain(data)
    style = _full_style(workspace)
    pdf = render_pdf(workspace, template, data, language=language, style=style)
    filename = _clean_filename(filename)
    storage, name = S3Storage(), f"{workspace.id}/documents/{uuid4().hex}.pdf"
    try:
        saved = storage.upload_file(BytesIO(pdf), name, content_type="application/pdf")
    except (Boto3Error, BotoCoreError) as e:
        log_exception(e)
        saved = False
    if not saved:
        _remove_upload(storage, name)
        raise DocumentError(NOT_SAVED)
    record_type = getattr(record, "RECORD_TYPE", record._meta.model_name)
    try:
        with transaction.atomic():
            # Two versions sent at once get two numbers
            type(record)._base_manager.select_for_update().get(pk=record.pk)
            last = SentDocument.all_objects.filter(record_type=record_type, record_id=record.pk).aggregate(
                last=Max("version")
            )["last"]
            asset = FileAsset(
                attributes={"name": filename, "type": "application/pdf", "size": len(pdf)},
                asset=name,
                size=len(pdf),
                workspace=workspace,
                entity_type=SENT_DOCUMENT_ENTITY,
                is_uploaded=True,
                storage_metadata={"ContentType": "application/pdf", "ContentLength": len(pdf)},
            )
            # Without a maker: some older file addresses open a file for whoever made it
            asset.save(disable_auto_set_user=True)
            return SentDocument.objects.create(
                workspace=workspace,
                record_type=record_type,
                record_id=record.pk,
                version=(last or 0) + 1,
                template=template,
                language=language,
                data=data,
                style=style,
                file=asset,
                filename=filename,
                sha256=hashlib.sha256(pdf).hexdigest(),
                sent_by=sent_by,
            )
    except BaseException:
        _remove_upload(storage, name)
        raise


def document_bytes(document):
    """The PDF as it was sent, for a download or an attachment."""
    pdf = S3Storage().read_file(document.file.asset.name)
    if pdf is None:
        raise DocumentError(NOT_OPENED)
    if hashlib.sha256(pdf).hexdigest() != document.sha256:
        log_exception(Exception(f"The file of sent document {document.id} doesn't match its fingerprint"))
        raise DocumentError(CHANGED)
    return pdf


def pdf_response(pdf, filename, *, inline=False):
    response = HttpResponse(pdf, content_type="application/pdf")
    response["Content-Disposition"] = content_disposition_header(not inline, filename)
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "private, no-store"
    return response


def document_response(document, *, inline=False):
    """The PDF as an answer. Check first that this person may see the record it belongs to."""
    return pdf_response(document_bytes(document), document.filename, inline=inline)


def sent_document_data(document):
    return {
        "id": str(document.id),
        "version": document.version,
        "filename": document.filename,
        "sent_at": document.sent_at,
        "sent_by": person_name(document.sent_by),
    }
