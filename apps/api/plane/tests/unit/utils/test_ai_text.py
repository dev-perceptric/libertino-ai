# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Text on its way to a model and back: what's held back, what's put back, and what changed."""

import pytest

from plane.utils.ai.text import changes, digits, has_text, mask, names_in, paragraphs, plain, protect, restore

pytestmark = pytest.mark.unit

ANA = "0f0e7c1c-52f1-4d0f-9d2c-3a3b8f0c1a11"
MENTION = f'<mention-component entity_identifier="{ANA}" entity_name="user_mention" id="1"></mention-component>'
IMAGE = '<image-component id="2" src="5b1f8b8e-8f7c-4a34-a5a6-3b6f0e6b9f10" width="35%"></image-component>'
TABLE = "<table><tbody><tr><td><p>Fixed price</p></td></tr></tbody></table>"
CHECKLIST = (
    '<ul data-type="taskList"><li data-checked="true" data-type="taskItem">'
    '<label><input type="checkbox" checked="checked"></label><div><p>Logo</p></div></li></ul>'
)
IBAN = "DE89 3704 0044 0532 0130 00"
CARD = "4111 1111 1111 1111"


class TestThereAndBack:
    def test_mentions_links_and_tables_come_back_exactly(self):
        html = (
            f'<p class="block">Hi {MENTION}, see <a target="_blank" href="https://acme.test/a?b=1&amp;c=2">the '
            f"draft</a> now.</p>{TABLE}<p>Thanks</p>"
        )
        protected = protect(html)
        assert ANA not in protected.html and "acme.test" not in protected.html and "Fixed price" not in protected.html
        assert protected.html == '<p>Hi [[1]], see <a href="#1">the draft</a> now.</p>[[2]]<p>Thanks</p>'
        assert protected.kept == ["table"]
        back, lost = restore(protected.html.replace("now", "today"), protected)
        assert lost == []
        assert MENTION in back and "https://acme.test/a?b=1&amp;c=2" in back and "Fixed price" in back
        assert "today.</p><table>" in back

    @pytest.mark.parametrize("html, kept", [(IMAGE, "image"), (CHECKLIST, "checklist"), ("<pre>x = 1</pre>", "code")])
    def test_what_stays_as_it_was(self, html, kept):
        protected = protect(f"<p>Before</p>{html}<p>After</p>")
        assert protected.kept == [kept] and protected.html == "<p>Before</p>[[1]]<p>After</p>"
        back, lost = restore(protected.html, protected)
        assert lost == [] and back.startswith("<p>Before</p><") and back.endswith("><p>After</p>")

    def test_a_table_put_inside_a_paragraph_comes_out_again(self):
        protected = protect(f"<p>One</p>{TABLE}")
        assert restore("<p>[[1]]</p><p>One</p>", protected)[0].startswith("<table>")
        assert "<p>One </p><table>" in restore("<p>One [[1]]</p>", protected)[0]

    def test_a_lost_mention_is_reported(self):
        protected = protect(f'<p>{MENTION} please look at <a href="https://acme.test">this</a></p>')
        back, lost = restore("<p>Please look</p>", protected)
        assert back == "<p>Please look</p>"
        assert lost == [{"kind": "mention", "text": ANA}, {"kind": "link", "text": "https://acme.test"}]

    def test_a_mention_repeated_by_the_model_shows_once(self):
        protected = protect(f"<p>{MENTION} hi</p>")
        assert restore("<p>[[1]] [[1]] [[7]] hi</p>", protected)[0].count("mention-component entity") == 1

    def test_a_link_the_model_made_up_is_dropped(self):
        protected = protect("<p>x</p>")
        back, _ = restore('<p><a href="https://evil.example">x</a> <a href="#9">y</a></p>', protected)
        assert back == "<p>x y</p>"

    def test_scripts_and_handlers_are_gone(self):
        protected = protect("<p>x</p><script>steal()</script>")
        assert "steal" not in protected.html
        answer = (
            '<p onclick="a()" style="position:fixed">x</p><script>steal()</script><iframe src="https://evil.example">'
            '</iframe><img src="https://evil.example/1.png"><style>p{}</style><div data-x="1">y</div>'
            f"{MENTION}<!-- note -->"
        )
        assert restore(answer, protected)[0] == "<p>x</p>y"

    def test_text_that_looks_like_our_marks(self):
        protected = protect("<p>Write [[1]] here</p>")
        assert restore(protected.html, protected)[0] == "<p>Write [[1]] here</p>"

    def test_text_that_looks_like_html(self):
        protected = protect("<p>1 &lt; 2 &amp; &lt;b&gt;</p>")
        assert restore(protected.html, protected)[0] == "<p>1 &lt; 2 &amp; &lt;b&gt;</p>"


class TestBankDetails:
    @pytest.mark.parametrize(
        "secret",
        [IBAN, "DE89370400440532013000", "de89 3704 0044 0532 0130 00", "GB29-NWBK-6016-1331-9268-19", CARD,
         "4111111111111111", "3782 822463 10005"],
    )  # fmt: skip
    def test_they_never_leave(self, secret):
        text = f"Please pay to {secret} and thanks, Ana 2026"
        assert mask(text) == "Please pay to [left out] and thanks, Ana 2026"
        protected = protect(f"<p>{text}</p>")
        assert protected.html == "<p>Please pay to [[1]] and thanks, Ana 2026</p>"
        assert restore(protected.html, protected)[0] == f"<p>{text}</p>"

    def test_not_in_pieces_either(self):
        protected = protect("<p>Pay to <strong>DE89 3704</strong> 0044 0532 0130 00</p><p>Soon</p>")
        assert "3704" not in protected.html and "0044" not in protected.html and "Soon" in protected.html
        assert "<strong>DE89 3704</strong> 0044" in restore(protected.html, protected)[0]

    @pytest.mark.parametrize(
        "secret",
        ["DE89  3704  0044 0532 0130 00", "DE89.3704.0044.0532.0130.00", "DE89 3704 0044\n0532 0130 00",
         "IBANDE89370400440532013000", "4111.1111.1111.1111", "4111  1111\n1111 1111"],
    )  # fmt: skip
    def test_other_ways_to_write_them(self, secret):
        assert mask(f"Pay to {secret} now") in ("Pay to [left out] now", "Pay to IBAN[left out] now")

    @pytest.mark.parametrize(
        "text, masked",
        [
            ("Pay to sort code 20-00-00, account number 55779911, BIC BUKBGB22.",
             "Pay to sort code [left out], account number [left out], BIC [left out]."),
            ("Routing 021000021, account 123456789012", "Routing [left out], account [left out]"),
            ("Account number:\n55779911", "Account number:\n[left out]"),
            ("Kontonummer 1234567890, BLZ 370 400 44", "Kontonummer [left out], BLZ [left out]"),
            ("Kto.-Nr. 12345678", "Kto.-Nr. [left out]"),
            ("Numéro de compte : 00012345678", "Numéro de compte : [left out]"),
            ("numer konta 1234567890", "numer konta [left out]"),
            ("Счёт № 40817810099910004312, БИК 044525225", "Счёт № [left out], БИК [left out]"),
            ("口座番号：1234567", "口座番号：[left out]"),
            ("计账号 6222021234567890", "计账号 [left out]"),
            ("계좌번호 110-123-456789", "계좌번호 [left out]"),
            ("SWIFT: DEUTDEFF500", "SWIFT: [left out]"),
        ],
    )  # fmt: skip
    def test_numbers_after_words_such_as_account(self, text, masked):
        assert mask(text) == masked
        assert restore(protect(f"<p>{text}</p>").html, protect(f"<p>{text}</p>"))[0] == f"<p>{text}</p>"

    @pytest.mark.parametrize(
        "text",
        ["We made an account on 2026-12-23", "The account has 120000 visitors", "Account 2026-12-23", "account 4711",
         "Three dates: 2026.12.23 2026.12.24 2027.01.05", "swift BUILDINGS", "The discount 1234567"],
    )  # fmt: skip
    def test_what_only_looks_like_it(self, text):
        assert mask(text) == text

    @pytest.mark.parametrize(
        "text",
        ["Order 4111 1111 1111 1112", "Call +49 170 1234567", "Invoice 2026-0042", "1,000.50", "AB12 is fine", "2026"],
    )
    def test_other_numbers_stay(self, text):
        assert mask(text) == text


def _found(old, new, names=()):
    return [(row["kind"], row["text"]) for row in changes(old, new, list(names))]


class TestNames:
    @pytest.mark.parametrize(
        "text, found",
        [
            ("Please ask Hanna Bergmann at Fjordlab to sign.", ["Hanna Bergmann", "Fjordlab"]),
            ("The page is ready. Tell Marco, he knows.", ["Marco"]),
            ("I'll send it on Monday, and I think Ana can check.", ["Ana"]),
            ("Bitte frag Hanna Bergmann, ob die Rechnung und der Vertrag fertig sind.", ["Hanna Bergmann"]),
            ("nothing here", []),
            ("- Ship\n- Test it with Zoe", ["Zoe"]),
        ],
    )
    def test_names_in_a_text(self, text, found):
        assert names_in(text) == found

    def test_whole_words_only(self):
        assert _found("Ask Ann today", "Ask Anna today", ["Ann"]) == [("name", "Ann")]
        assert _found("Ann's page", "The page of ANN", ["Ann"]) == []
        assert _found("田中さんに確認", "田中さんへ", ["田中"]) == []


class TestWhatChanged:
    def test_a_number(self):
        assert _found("Ready on 12 March", "Ready on 13 March") == [("number", "12"), ("number", "13")]

    def test_a_new_number(self):
        assert _found("It's late", "It's 3 days late") == [("number", "3")]

    def test_one_of_two_the_same(self):
        assert _found("5 pages, 5 images", "5 pages and images") == [("number", "5")]

    def test_a_dropped_name(self):
        assert _found("Ask Ana Ruiz or Marco", "Ask marco", ["Ana Ruiz", "Marco", "Zoe"]) == [("name", "Ana Ruiz")]

    def test_a_link(self):
        assert _found("See https://acme.test/1.", "See https://acme.test/2.") == [
            ("link", "https://acme.test/1"),
            ("link", "https://acme.test/2"),
        ]

    def test_another_way_to_write_it(self):
        assert _found("€1,000.50 on 3.4.", "1.000,50 € am 3.4.") == []
        assert digits("10.5") != digits("105")


def test_which_side_changed():
    rows = changes("Ready on 12 March", "Ready on 13 March")
    assert [(row["text"], row["is_new"]) for row in rows] == [("12", False), ("13", True)]


@pytest.mark.parametrize("html", ["", None, "<p></p>", f"<p>{IMAGE}</p>", f"<p>{MENTION} </p>", "<p>...</p>", TABLE])
def test_nothing_to_work_on(html):
    assert not has_text(protect(html))


def test_something_to_work_on():
    assert has_text(protect(f"<p>{MENTION} hi</p>"))


def test_plain():
    html = f"<h2>Plan</h2><p>Hi {MENTION}<br>See <a href='https://a.test'>this</a></p><ul><li>One</li><li>Two</li></ul>"
    assert plain(html, {ANA: "Ana Ruiz"}) == "Plan\nHi @Ana Ruiz\nSee this\nOne\nTwo"
    assert plain(None) == ""


def test_paragraphs():
    text = "Hi <b>Ana</b>,\nsee https://a.test\r\n\r\n\n\nBye & thanks "
    assert paragraphs(text) == "<p>Hi &lt;b&gt;Ana&lt;/b&gt;,<br>see https://a.test</p><p>Bye &amp; thanks</p>"
    assert paragraphs("  ") == ""
