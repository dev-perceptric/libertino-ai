# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Emails about reports, each to one address."""

# Python imports
from datetime import date
from decimal import Decimal
from email.utils import formataddr, parseaddr

# Django imports
from django.conf import settings
from django.core.mail import EmailMultiAlternatives, get_connection
from django.template.loader import render_to_string

# Module imports
from plane.license.utils.instance_value import get_email_configuration
from plane.utils.client_portal import DEFAULT_ACCENT_COLOR, person_name
from plane.utils.email import generate_plain_text_from_html
from plane.utils.reporting.files import make_file
from plane.utils.reporting.limits import FILE_JOB_SECONDS, TooSlow, limited_time
from plane.utils.reporting.pdf import MAX_PDF_ROWS, NOT_NOW, TOO_LONG_FOR_PDF
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.query import ReportRun, count_rows, run_report
from plane.utils.reporting.table import Table
from plane.utils.reporting.words import dates_text, day_text, duration, time_text, words_with

MAX_ATTACHED = 50_000
MAX_SHOWN = 20
# More doesn't fit on a phone. The file has them all
MAX_SHOWN_COLUMNS = 6


def send_note(to, workspace, *, subject, heading, body, button, url):
    """One short email with a button."""
    note = {"heading": heading, "body": body, "button": button, "url": url}
    send_mail(to, workspace, subject, "emails/reports/message.html", note)


def send_mail(to, workspace, subject, template, context, files=()):
    origin = (settings.WEB_URL or settings.APP_BASE_URL or "").rstrip("/")
    logo_url = workspace.logo_url or ""
    html_content = render_to_string(
        template,
        {
            **context,
            "workspace_name": workspace.name,
            "logo_url": f"{origin}{logo_url}" if logo_url.startswith("/") else logo_url,
            "accent_color": DEFAULT_ACCENT_COLOR,
            "url": f"{origin}{context['url']}" if context.get("url") else "",
        },
    )
    (host, user, password, port, use_tls, use_ssl, sender) = get_email_configuration()
    connection = get_connection(
        host=host,
        port=int(port),
        username=user,
        password=password,
        use_tls=use_tls == "1",
        use_ssl=use_ssl == "1",
    )
    message = EmailMultiAlternatives(
        # Names can hold line breaks, and a subject can't
        subject=" ".join(subject.split()),
        body=generate_plain_text_from_html(html_content),
        # People read the agency's name, sent from the instance's own address
        from_email=formataddr((" ".join(workspace.name.split()), parseaddr(sender)[1])),
        to=[to],
        connection=connection,
    )
    message.attach_alternative(html_content, "text/html")
    for file in files:
        message.attach(*file)
    message.send()


def send_report(definition, reader, *, name, to, format, url, is_outside, skips_empty=True):
    """One report to one address, as this reader sees it. False when there's nothing to send."""
    # A file with every row, and an email with the first level only
    short = {**definition, "groups": definition["groups"][:1], "chart": {"kind": "table"}}
    is_pdf = format == "pdf"
    file, lines, table = None, [], {}
    ask = f"Ask {person_name(reader.user)} for the file." if is_outside else "Open the report to download it."
    too_long_for_pdf = (
        f"This one is too long for a PDF. {ask if is_outside else 'Open the report to download it as Excel.'}"
    )
    try:
        with limited_time(FILE_JOB_SECONDS):
            answer = run_report(short, reader, limit=MAX_SHOWN)
            if answer["total"]:
                table = _table(ReportRun(short, reader), answer)
                if answer["total"] > MAX_SHOWN:
                    lines.append(f"And {answer['total'] - MAX_SHOWN:,} more.")
                if count_rows(definition, reader) <= (MAX_PDF_ROWS if is_pdf else MAX_ATTACHED):
                    file = make_file(definition, reader, format=format, name=name, labels={})
                elif is_pdf:
                    lines.append(too_long_for_pdf)
                else:
                    lines.append(f"This one is too long for an email. {ask}")
            elif skips_empty:
                return False
            else:
                lines.append("Nothing in this period.")
            scope = answer["scope"]
            if scope["seen"] < scope["all"] and not is_outside:
                lines.append(f"You see {scope['seen']} of {scope['all']} projects.")
    except TooSlow:
        lines.append(f"This report takes too long for an email. {ask}")
        file = None
    files = []
    try:
        files = [file()] if file else []
    except ReportError as error:
        # The table goes out either way
        reason = error.payload["error"]
        if reason == TOO_LONG_FOR_PDF:
            lines.append(too_long_for_pdf)
        elif reason == NOT_NOW or is_outside:
            lines.append(f"We couldn't make the PDF this time. {ask}")
        else:
            lines.append(f"{reason} {ask}")
    period = ReportRun(short, reader).period
    dates = dates_text(period.start, period.end) if period else day_text(reader.today)
    send_mail(
        to,
        reader.workspace,
        f"{name}, {dates}",
        "emails/reports/report.html",
        {
            "heading": name,
            "body": dates,
            **table,
            "lines": lines,
            "button": "Open the report",
            "url": "" if is_outside else url,
            "sent_by": person_name(reader.user) if is_outside else "",
        },
        files,
    )
    return True


def _table(run, answer):
    """The first rows, written out the way people say them."""
    table = Table(run, words_with({}))
    keys = [*run.groups, *run.visible]
    is_number = [run.source.number(key) is not None for key in keys]

    def cells(values):
        texts = [_text(key, kind, value) for key, kind, value in zip(keys, table.kinds, values)]
        return [{"text": text, "is_number": number} for text, number in zip(texts, is_number)][:MAX_SHOWN_COLUMNS]

    return {
        "columns": [{"word": word, "is_number": number} for word, number in zip(table.header(), is_number)][
            :MAX_SHOWN_COLUMNS
        ],
        "rows": [cells(table.row(row)) for row in answer["rows"]],
        "total": cells(table.total()) if any(is_number[:MAX_SHOWN_COLUMNS]) else [],
    }


def _text(key, kind, value):
    if value is None:
        return ""
    if isinstance(value, str) and kind in ("date", "time"):
        try:
            day = date.fromisoformat(value)
        except ValueError:
            # A word, such as the one for none
            return value
        return time_text(key, day) if kind == "time" else day_text(day)
    if isinstance(value, str):
        return value
    if kind == "minutes":
        return duration(value)
    if kind == "money":
        return ", ".join(f"{Decimal(row['amount']):,} {row['currency']}" for row in value)
    return f"{value * 100:.0f}%" if kind == "share" else f"{value:,}"
