# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Downloads of reports. Short files come right away, long ones arrive by email as a private link."""

# Python imports
import io
import uuid
from datetime import date, timedelta

# Django imports
from django.utils import timezone

# Module imports
from plane.db.models import FileAsset, ReportExport
from plane.settings.storage import S3Storage
from plane.utils.exception_logger import log_exception
from plane.utils.project_template_store import language_of
from plane.utils.reporting.answers import TOO_LONG, is_on_team
from plane.utils.reporting.files import MAX_ROWS, make_file
from plane.utils.reporting.limits import FILE_JOB_SECONDS, FILE_SECONDS, TooSlow, limited_time
from plane.utils.reporting.mail import send_note
from plane.utils.reporting.pdf import MAX_PDF_ROWS, TOO_MANY_ROWS
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.query import SOURCES, Reader, ReportRun, count_rows
from plane.utils.reporting.words import words_with

MAX_DIRECT = 50_000
LINK_DAYS = 7
LINK_SECONDS = 60
# How long we remember that a file was there
KEPT_DAYS = 30
PRIVATE_EXPORT = "PRIVATE_REPORT_EXPORT"


# Right away, or by email


def file_or_export(reader, definition, *, format, name, labels, report=None):
    """(file, None), or (None, export) when it's too long or too slow to wait for."""
    name = name or words_with(labels)[definition["source"]]
    file = None
    try:
        with limited_time(FILE_SECONDS):
            rows = count_rows(definition, reader)
            if rows > MAX_ROWS:
                raise ReportError(f"That's more than {MAX_ROWS:,} rows. Pick a shorter period.", "period")
            if format == "pdf" and rows > MAX_PDF_ROWS:
                raise ReportError(TOO_MANY_ROWS, "format")
            if rows <= MAX_DIRECT:
                language = language_of(reader.user) or "en"
                file = make_file(definition, reader, format=format, name=name, labels=labels, language=language)
    except TooSlow:
        pass
    if file:
        return file(), None
    return None, start_export(reader, definition, format=format, name=name, labels=labels, report=report)


def start_export(reader, definition, *, format, name, labels, report):
    from plane.bgtasks.report_task import export_report

    asked = {
        "owner": reader.user,
        "workspace": reader.workspace,
        "report": report,
        "name": name[:100],
        "format": format,
        "definition": definition,
        "options": {
            "today": reader.today.isoformat(),
            "week_start": reader.week_start,
            "labels": {key: word for key, word in labels.items() if words_with(labels).get(key) == word},
        },
    }
    # A second click on the button gets the file that's already being made
    lately = timezone.now() - timedelta(seconds=FILE_JOB_SECONDS)
    export = ReportExport.objects.filter(**asked, state=ReportExport.State.WAITING, created_at__gte=lately).first()
    if export is None:
        export = ReportExport.objects.create(**asked)
        export_report.delay(str(export.id))
    return export


def finish_export(export):
    """Makes the file, keeps it for a week, and emails its link to the person who asked."""
    if export.state != ReportExport.State.WAITING:
        return
    owner, workspace, options = export.owner, export.workspace, export.options
    if not is_on_team(owner, workspace):
        _finish(export, state=ReportExport.State.FAILED)
        return
    asset, reason = None, "Something went wrong on our side. Try again in a while."
    try:
        with timezone.override(owner.user_timezone), limited_time(FILE_JOB_SECONDS):
            reader = Reader(owner, workspace, date.fromisoformat(options["today"]), options["week_start"])
            run = ReportRun(export.definition, reader)
            rows, columns = run.rows.count(run.groups), run.visible
            file = make_file(
                export.definition,
                reader,
                format=export.format,
                name=export.name,
                labels=options["labels"],
                language=language_of(owner) or "en",
            )
        filename, content, content_type = file()
        asset = _store(workspace, filename, content, content_type)
    except TooSlow:
        reason = TOO_LONG
    except ReportError as error:
        reason = error.payload["error"]
    except Exception as error:
        log_exception(error)
    if asset is None:
        if _finish(export, state=ReportExport.State.FAILED):
            send_note(
                owner.email,
                workspace,
                subject=f"We couldn't make your file: {export.name}",
                heading="We couldn't make your file",
                body=reason,
                button="Open reports",
                url=f"/{workspace.slug}/reports",
            )
        return
    expires_at = timezone.now() + timedelta(days=LINK_DAYS)
    # What's in the file, for whoever asks for it later
    options = {**options, "columns": columns}
    ready = {"state": ReportExport.State.READY, "asset": asset, "rows": rows, "options": options}
    if not _finish(export, **ready, expires_at=expires_at):
        # The same job ran twice, and the other one was first
        _throw_away(asset)
        return
    send_note(
        owner.email,
        workspace,
        subject=f"Your file is ready: {export.name}",
        heading="Your file is ready",
        body=f"{export.name} has {rows:,} rows. Only you can download it, for the next {LINK_DAYS} days.",
        button="Download the file",
        url=f"/{workspace.slug}/reports?download={export.id}",
    )


def _finish(export, **changes):
    """Whether this was the first time it finished."""
    waiting = ReportExport.objects.filter(pk=export.pk, state=ReportExport.State.WAITING)
    return waiting.update(**changes, updated_at=timezone.now()) == 1


def _store(workspace, filename, content, content_type):
    """A file nobody can reach through the pages for files. Its export checks who asks."""
    key = f"{workspace.id}/{uuid.uuid4().hex}-{filename}"
    # Without extra_args of our own, calls share one
    if not S3Storage().upload_file(io.BytesIO(content), key, content_type, extra_args={}):
        return None
    asset = FileAsset(
        workspace=workspace,
        asset=key,
        attributes={"name": filename, "type": content_type, "size": len(content)},
        size=len(content),
        entity_type=PRIVATE_EXPORT,
        is_uploaded=True,
    )
    # It's nobody's upload, so nobody gets the rights of an uploader
    asset.save(disable_auto_set_user=True)
    return asset


def _throw_away(asset):
    if not S3Storage().delete_files([str(asset.asset)]):
        return False
    asset.delete(soft=False)
    return True


def sees_file(export) -> bool:
    """Whether the person who asked for it may still see every number in it."""
    source = SOURCES[export.definition["source"]]
    reader = Reader(export.owner, export.workspace, timezone.now().date(), export.options["week_start"])
    columns = export.options.get("columns", export.definition["columns"])
    return all(reader.sees(source, source.column(key)) for key in columns)


def download_link(export, request):
    asset = export.asset
    return S3Storage(request=request).generate_presigned_url(
        str(asset.asset), expiration=LINK_SECONDS, disposition="attachment", filename=asset.attributes["name"]
    )


def clean_up_exports():
    """Deletes files after their week. A file that can't be deleted now is tried again tomorrow."""
    now = timezone.now()
    for export in ReportExport.objects.filter(expires_at__lt=now, asset__isnull=False).select_related("asset"):
        _throw_away(export.asset)
    for export in ReportExport.objects.filter(created_at__lt=now - timedelta(days=KEPT_DAYS), asset__isnull=True):
        export.delete(soft=False)
