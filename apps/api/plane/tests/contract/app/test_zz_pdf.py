import json, os
from plane.tests.contract.app.test_report_pdf_app import *  # noqa
from plane.tests.contract.app.test_report_pdf_app import _export, BY_CLIENT, EVERY_ENTRY, UNSUPPORTED  # noqa
for name in ("TestADownload", "TestWhoSeesWhat", "TestBySchedule", "test_no_transaction_while_drawing"): globals().pop(name)
def test_dump(admin, member, entries, riverside, live):
    f = [{"field": "client", "op": "is", "value": [str(riverside.id), None]}, {"field": "date", "op": "more", "value": "2026-12-02"}, {"field": "minutes", "op": "less", "value": 600}]
    for kind in ("table", "number", "bars", "donut"):
        assert _export(admin, definition={**BY_CLIENT, "filters": f, "chart": {"kind": kind, **({} if kind == "table" else {"column": "minutes"})}}).status_code == 200
    for kind in ("line", "stacked"):
        assert _export(admin, definition={**BY_CLIENT, "groups": ["month", "client"], "chart": {"kind": kind, "column": "minutes"}}).status_code == 200
    assert _export(member, definition=EVERY_ENTRY).status_code == 200
    for source, columns in (("projects", ["project", "client", "is_archived", "health", "start_date", "created_at", "minutes", "open_count"]), ("clients", ["client", "project", "monthly_hours", "created_at", "minutes", "billable_share"])):
        r = _export(admin, definition={"source": source, "period": {"key": "this_month"}, "columns": columns, "chart": {"kind": "bars", "column": "minutes"}})
        assert r.status_code == 200, r.content
    r = _export(admin, definition={"source": "work_items", "date": "created_at", "period": {"key": "this_year"}, "columns": ["work_item", "person", "label", "is_late", "due_date", "created_at", "done_share", "open_count"], "chart": {"kind": "table"}})
    assert r.status_code == 200, r.content
    json.dump(live.bodies(), open(os.environ["DUMP"], "w"))
