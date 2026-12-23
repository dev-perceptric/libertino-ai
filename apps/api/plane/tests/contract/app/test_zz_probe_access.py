import pytest
from plane.tests.contract.app.test_shared_pages_app import *  # noqa
from plane.tests.contract.app import test_shared_pages_app as T
from plane.db.models import PageShare, WorkspaceMember, Milestone, ProjectPage
from plane.tests.factories import *  # noqa
pytestmark = [pytest.mark.contract, pytest.mark.django_db]
for n in list(globals()):
    if n.startswith("Test") and n != "TestCase": del globals()[n]
    elif n.startswith("test_"): del globals()[n]

@pytest.mark.parametrize("logo", [["x"], {"in_use": "emoji", "emoji": "x"}, {"in_use": ["a"]}, {"in_use":"emoji","emoji":{"value":{"a":1}}}])
def test_probe_logo(member, base, page, acme, share_url, logo):
    m = member()
    r = m.patch(f"{base}/pages/{page.id}/", {"logo_props": logo}, format="json")
    print("PATCH", r.status_code)
    c = acme.client if hasattr(acme, "client") else acme
    r = T._documents(c)
    print("LOGO", logo, r)

def test_probe_offset(acme, share_url):
    c = acme.client if hasattr(acme, "client") else acme
    print("OFFSET", c.get("/api/portal/northside/documents/?offset=" + "9"*30).status_code)

def test_probe_guest_contact(ws, web, page, acme, base, url, share_url):
    """A client who's also a workspace+project guest gets nothing on the team side."""
    c = acme.client if hasattr(acme, "client") else acme
    WorkspaceMemberFactory(workspace=ws, member=c.user, role=5)
    ProjectMemberFactory(project=web, workspace=ws, member=c.user, role=5)
    for p in [url, f"{base}/page-shares/", f"{base}/milestones/", share_url, share_url + "comments/"]:
        print("GUEST", p[-30:], [getattr(c, v)(p, {}, format="json").status_code for v in ("get", "post", "patch", "delete")])

def test_probe_other(admin, web, page, acme, lumen, share_url, url, base):
    l = lumen.client if hasattr(lumen, "client") else lumen
    sid = share_url.rstrip("/").split("/")[-1]
    for p in ("", "comments/"):
        print("LUMEN", l.get(f"/api/portal/northside/documents/{sid}/{p}").status_code, l.post(f"/api/portal/northside/documents/{sid}/comments/", {"text": "x"}, format="json").status_code)
    print("PREVIEW by client", l.get(f"/api/portal/northside/documents/?preview={PageShare.objects.get(pk=sid).company_id}").status_code)

def test_probe_html(web, page, acme, share_url):
    c = acme.client if hasattr(acme, "client") else acme
    page.description_html = '''<p><a href="javascript:alert(1)">j</a><a href="//evil.test/x">e</a><a href="data:text/html,x">d</a>
<svg><style><img src=x onerror=alert(1)></style></svg><math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">
<span data-text-color="red;background:url(//evil.test/a)">t</span><img src="//evil.test/p.png">
<div data-block-type="callout-component" data-logo-in-use="emoji" data-emoji-url="https://cdn.jsdelivr.net.evil.test/x">c</div>
<table><tr background="red;background-image:url(//evil)"><td textColor="u\\72l(//evil)">x</td></tr></table>
<image-component src="https://evil.test/a.png"></image-component><p style="background-color:url(//evil.test/z);color:red">s</p>'''
    page.save()
    r = T._document(c, share_url)
    print("HTML", r.json()["html"] if hasattr(r, "json") else r)
