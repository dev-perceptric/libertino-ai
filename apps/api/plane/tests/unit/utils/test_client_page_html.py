# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's left of a page's text once a client reads it."""

from uuid import uuid4

import pytest

from plane.db.models import (
    ClientCompany,
    ClientWorkItem,
    FileAsset,
    Issue,
    Page,
    ProjectPage,
    State,
)
from plane.tests.factories import ProjectFactory, UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.client_page_html import client_page_html, page_file_ids

pytestmark = [pytest.mark.unit, pytest.mark.django_db]

EMOJI = "https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/1f4a1.png"


@pytest.fixture(autouse=True)
def addresses(settings):
    settings.WEB_URL = "https://app.libertino.test"
    settings.APP_BASE_URL = "https://team.libertino.test:8443/"


@pytest.fixture
def tess(db):
    return UserFactory(first_name="Tess", last_name="Hill")


@pytest.fixture
def ws(tess):
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=tess)
    WorkspaceMemberFactory(workspace=workspace, member=tess, role=20)
    return workspace


@pytest.fixture
def web(ws):
    project = ProjectFactory(workspace=ws, name="Website", identifier="WEB")
    State.objects.create(name="Todo", group="unstarted", project=project, workspace=ws, default=True)
    return project


@pytest.fixture
def acme(ws):
    return ClientCompany.objects.create(workspace=ws, name="Acme")


@pytest.fixture
def read(web, tess, acme):
    """The page as someone at Acme reads it."""

    def read(html, name="Brand guide"):
        page = Page.objects.create(workspace=web.workspace, name=name, owned_by=tess, description_html=html)
        ProjectPage.objects.create(workspace=web.workspace, project=web, page=page)
        return client_page_html(page, company_ids=[acme.id], slug="northside")

    return read


def _work(project, company=None, **kwargs):
    issue = Issue.objects.create(project=project, workspace=project.workspace, name="Homepage")
    return issue, company and ClientWorkItem.objects.create(project=project, issue=issue, company=company, **kwargs)


def _picture(of_page, **kwargs):
    return FileAsset.objects.create(
        **{
            "workspace": of_page.workspace,
            "page": of_page,
            "asset": f"{uuid4().hex}.png",
            "attributes": {"name": "logo.png", "type": "image/png"},
            "entity_type": "PAGE_DESCRIPTION",
            "is_uploaded": True,
            **kwargs,
        }
    )


def _mention(user_id, kind="user_mention"):
    return f'<mention-component entity_name="{kind}" entity_identifier="{user_id}" id="{uuid4()}"></mention-component>'


@pytest.mark.parametrize(
    "html, expected",
    [
        (
            '<p><a href="/northside/browse/WEB-9/">Hidden <strong>thing</strong></a></p>',
            "Hidden <strong>thing</strong>",
        ),
        ('<p><a href="https://app.libertino.test/northside/projects/">Projects</a></p>', "Projects"),
        ('<p><a href="https://team.libertino.test/northside/">The app</a></p>', "The app"),
        ('<p><img src="https://elsewhere.test/pixel.png"></p>', ""),
        ("<p>Hi<!-- margin is 40% --></p>", "Hi"),
        # A browser ends this comment earlier than some parsers do
        ("<p>Hi<!--><!-- margin is 40% --></p>", "Hi"),
        ("", None),
    ],
)
def test_what_a_client_reads(read, html, expected):
    assert read(html) == ("" if expected is None else f"<p>{expected}</p>")


class TestMentions:
    def test_people_become_their_names(self, read, tess):
        assert read(f"<p>Ask {_mention(tess.id)} today</p>") == "<p>Ask @Tess Hill today</p>"

    def test_a_name_is_only_text(self, read, ws):
        person = UserFactory(first_name="<b>Bo</b>", last_name="Lind")
        WorkspaceMemberFactory(workspace=ws, member=person, role=15)
        assert read(f"<p>{_mention(person.id)}</p>") == "<p>@&lt;b&gt;Bo&lt;/b&gt; Lind</p>"

    def test_people_who_left_keep_their_name(self, read, ws):
        person = UserFactory(first_name="Omar", last_name="Reyes")
        WorkspaceMemberFactory(workspace=ws, member=person, role=15, is_active=False)
        assert read(f"<p>{_mention(person.id)}</p>") == "<p>@Omar Reyes</p>"

    @pytest.mark.parametrize("who", ["nobody", "not an id", "another agency"])
    def test_an_unknown_person(self, read, who):
        stranger = UserFactory(first_name="Sam", last_name="Bell")
        user_id = {"nobody": uuid4(), "not an id": "tess", "another agency": stranger.id}[who]
        assert read(f"<p>{_mention(user_id)}</p>") == "<p>@someone</p>"

    def test_mentions_of_other_things_leave_nothing(self, read):
        assert read(f"<p>See {_mention(uuid4(), 'issue')}</p>") == "<p>See </p>"

    def test_text_after_a_broken_mention_stays(self, read, tess):
        html = f'<p><mention-component entity_identifier="{tess.id}"> has the last word</p><p>Next</p>'
        assert read(html) == "<p>@Tess Hill has the last word</p><p>Next</p>"


class TestLinks:
    def test_a_link_to_their_own_request_opens_in_the_portal(self, read, web, acme):
        issue, item = _work(web, acme)
        key = f"WEB-{issue.sequence_id}"
        for href in (
            f"/northside/browse/{key}/",
            f"/northside/browse/{key.lower()}",
            f"https://app.libertino.test/northside/browse/{key}/?a=1#comments",
            f"/northside/projects/{web.id}/issues/{issue.id}",
            f"https://team.libertino.test:8443/northside/projects/{web.id}/issues/{issue.id}/",
        ):
            html = read(f'<p><a href="{href}">Homepage</a></p>')
            assert f'href="/portal/northside/requests/{item.id}"' in html, href
            assert str(issue.id) not in html and key not in html

    def test_work_of_others_and_hidden_work_is_plain_text(self, read, ws, web, acme):
        lumen = ClientCompany.objects.create(workspace=ws, name="Lumen")
        south = ProjectFactory(workspace=WorkspaceFactory(slug="southbank"), identifier="WEB")
        State.objects.create(name="Todo", group="unstarted", project=south, workspace=south.workspace, default=True)
        for issue, slug in (
            (_work(web, lumen)[0], "northside"),
            (_work(web, acme, is_shared=False)[0], "northside"),
            (_work(web)[0], "northside"),
            (_work(south)[0], "southbank"),
        ):
            for path in (f"browse/WEB-{issue.sequence_id}", f"projects/{issue.project_id}/issues/{issue.id}"):
                assert read(f'<p><a href="/{slug}/{path}/">Homepage</a></p>') == "<p>Homepage</p>"

    def test_the_same_key_in_another_workspace_is_not_theirs(self, read, web, acme):
        issue, _ = _work(web, acme)
        assert read(f'<p><a href="/southbank/browse/WEB-{issue.sequence_id}/">Theirs</a></p>') == "<p>Theirs</p>"

    @pytest.mark.parametrize(
        "href",
        [
            "https://fonts.test/inter?weight=400",
            "http://app.libertino.test.elsewhere.test/northside/",
            "//fonts.test/inter",
            "mailto:hello@northside.test",
            "tel:+3112345",
            "https://app.libertino.test/spaces/pages/4f1c",
            "/spaces/issues/4f1c/",
        ],
    )
    def test_other_websites_and_public_links_stay(self, read, href):
        assert f'href="{href}"' in read(f'<p><a href="{href}">Look</a></p>')

    def test_links_to_the_apps_old_address_are_links_into_the_app(self, read, settings):
        settings.PREVIOUS_WEB_URLS = ["https://libertino.test"]
        assert read('<p><a href="https://libertino.test/northside/browse/WEB-9/">Look</a></p>') == "<p>Look</p>"
        link = '<a href="https://libertino.test/portal/northside/">Look</a>'
        assert 'href="/portal/northside"' in read(f"<p>{link}</p>")

    def test_links_into_their_own_portal_stay(self, read, web, acme):
        _, item = _work(web, acme)
        home = "/portal/northside"
        # A link copied from "View as client" names a client
        for href, path in (
            ("https://app.libertino.test/portal/northside/", home),
            ("/portal/northside", home),
            (f"/portal/northside/requests/new/?preview={uuid4()}", f"{home}/requests/new"),
            (f"https://team.libertino.test:8443/portal/northside/requests/{item.id}/", f"{home}/requests/{item.id}"),
            ("/portal/northside/files/#top", f"{home}/files"),
            (f"/portal/northside/documents/{acme.id}/", f"{home}/documents/{acme.id}"),
        ):
            assert f'href="{path}"' in read(f'<p><a href="{href}">Look</a></p>'), href

    def test_a_request_in_the_portal_that_is_not_theirs_is_plain_text(self, read, ws, web, acme):
        lumen = ClientCompany.objects.create(workspace=ws, name="Lumen")
        for _, item in (_work(web, lumen), _work(web, acme, is_shared=False)):
            assert read(f'<p><a href="/portal/northside/requests/{item.id}/">Look</a></p>') == "<p>Look</p>"

    @pytest.mark.parametrize(
        "href",
        [
            "/spaces/../northside/browse/WEB-9/",
            "/spaces/%2e%2e/northside/browse/WEB-9/",
            "/spaces/..%5Cnorthside/browse/WEB-9/",
            "\\northside\\browse\\WEB-9",
            "https:/northside/browse/WEB-9/",
            "https:northside/browse/WEB-9/",
            "//app.libertino.test/northside/",
            "https://APP.libertino.test./northside/",
            "https://me@app.libertino.test/northside/",
            "https://app.libertino.test\\northside",
            "https://[app/northside/",
            "northside/browse/WEB-9/",
            "?peek=WEB-9",
            "/spacesuit/",
            "/portal/southbank/requests/new/",
            "/portal/northside-two/",
            "/portal/northside/../../northside/browse/WEB-9/",
            "/portal/join/?token=abc",
        ],
    )
    def test_other_ways_to_write_a_link_into_the_app(self, read, href):
        assert read(f'<p><a href="{href}">Look</a></p>') == "<p>Look</p>"

    def test_one_query_for_many_links(self, read, web, acme, django_assert_max_num_queries):
        issue, _ = _work(web, acme)
        page = Page(workspace=web.workspace, owned_by=web.workspace.owner)
        page.description_html = f'<p><a href="/northside/browse/WEB-{issue.sequence_id}/">One</a></p>' + "".join(
            f'<p><a href="/northside/browse/WEB-{number}/">{number}</a></p>' for number in range(1000, 1050)
        )
        with django_assert_max_num_queries(1):
            client_page_html(page, company_ids=[acme.id], slug="northside")


class TestPictures:
    @pytest.fixture
    def page(self, web, tess):
        return Page.objects.create(workspace=web.workspace, name="Brand guide", owned_by=tess)

    def _with(self, page, *sources):
        page.description_html = "".join(
            f'<image-component src="{src}" id="{uuid4()}" width="300px"></image-component>' for src in sources
        )
        return page

    def _read(self, page, acme):
        return client_page_html(page, company_ids=[acme.id], slug="northside")

    def test_a_picture_of_this_page_stays(self, page, acme):
        picture = _picture(page)
        html = self._read(self._with(page, picture.id), acme)
        assert f'src="{picture.id}"' in html and 'width="300px"' in html
        assert page_file_ids(page) == {str(picture.id)}

    def test_pictures_that_are_not_its_own_are_dropped(self, page, web, tess, ws, acme):
        other = Page.objects.create(workspace=ws, name="Prices", owned_by=tess)
        wrong = [
            _picture(other).id,
            _picture(page, page=None).id,
            _picture(page, is_uploaded=False).id,
            _picture(page, is_deleted=True).id,
            _picture(page, workspace=WorkspaceFactory(slug="southbank")).id,
            uuid4(),
            "https://elsewhere.test/pixel.png",
            "",
        ]
        assert self._read(self._with(page, *wrong), acme) == ""
        assert page_file_ids(page) == set()

    def test_a_picture_that_left_the_text_is_not_part_of_the_page(self, page):
        kept, removed, commented = _picture(page), _picture(page), _picture(page)
        self._with(page, kept.id)
        page.description_html += f'<p>{removed.id}</p><!-- <image-component src="{commented.id}"></image-component> -->'
        assert page_file_ids(page) == {str(kept.id)}


class TestWhatStaysAndGoes:
    @pytest.mark.parametrize(
        "html",
        [
            '<table><tbody><tr><th background="#f5f5f5" colspan="2"><p>Color</p></th></tr></tbody></table>',
            '<table><tbody><tr><td background="var(--colors-gray)" colwidth="150"><p>1</p></td></tr></tbody></table>',
            '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><p>Pick a font</p></li></ul>',
            f'<div data-block-type="callout-component" data-emoji-url="{EMOJI}" data-logo-in-use="emoji"><p></p></div>',
            '<p style="text-align:center">A <span data-text-color="purple">word</span></p>',
            "<h1>Title</h1><blockquote><p>Said</p></blockquote><pre><code>x &lt; y</code></pre>",
        ],
        ids=["table", "column", "task list", "callout", "colors", "text"],
    )
    def test_what_the_editor_makes_survives(self, read, html):
        assert read(html) == html

    def test_scripts_and_event_handlers_are_gone(self, read):
        html = (
            '<p onclick="alert(1)">Hi<script>alert(1)</script><iframe src="https://elsewhere.test"></iframe>'
            '<a href="javascript:alert(1)">Look</a></p><p style="position:fixed;background:url(//x.test)">There</p>'
        )
        clean = read(html)
        assert "Hi" in clean and "Look" in clean and "There" in clean
        for word in ("alert", "script", "iframe", "elsewhere", "position", "url("):
            assert word not in clean

    def test_nothing_is_loaded_from_other_hosts(self, read):
        """Another host would learn when the client reads the page."""
        html = (
            '<div data-block-type="callout-component" data-emoji-url="https://elsewhere.test/a.png"><p>Hi</p></div>'
            '<table background="//elsewhere.test"><tbody><tr background="https://elsewhere.test/b.png">'
            '<td background="red;background-image:url(//elsewhere.test)" textcolor="url(elsewhere)"><p>1</p></td>'
            "</tr></tbody></table>"
        )
        clean = read(html)
        assert "elsewhere" not in clean
        assert 'data-block-type="callout-component"' in clean and "<p>1</p>" in clean

    def test_no_ids_of_people_or_hidden_work_are_left(self, read, web, tess):
        issue, _ = _work(web)
        clean = read(
            f"<p>{_mention(tess.id)} made "
            f'<a href="/northside/projects/{web.id}/issues/{issue.id}/">this</a> and '
            f'<a href="/northside/browse/WEB-{issue.sequence_id}/">that</a></p>'
        )
        for hidden in (tess.id, issue.id, web.id, f"WEB-{issue.sequence_id}"):
            assert str(hidden) not in clean
        assert clean == "<p>@Tess Hill made this and that</p>"
