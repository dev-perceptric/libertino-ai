# Throwaway: checks of the reviewer. Not committed.
import pytest

from plane.tests.contract.app.deal.test_proposals import url

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager", "calm")]


def test_history_of_a_recorded_yes(admin, mia, deal, sent, cleo, django_capture_on_commit_callbacks):
    proposal = sent(deal, [cleo])
    with django_capture_on_commit_callbacks(execute=True):
        admin.ok("post", url(proposal, "record-yes"), {"contact_id": str(cleo.id), "note": "Phone", "tells_client": True})
    rows = mia.call("get", f"deals/{deal.id}/timeline/")
    print("STATUS", rows.status_code)
    for row in rows.data.get("results", []) if rows.status_code == 200 else []:
        if row.get("record_type") == "proposal":
            print("ROW", row)
    print("ACT", mia.call("get", f"activity/proposal/{proposal.id}/").data)
