# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Text on its way to a model and back.

The model gets words and simple formatting. Mentions, images, tables, code, addresses of links and bank
details stay here, with a mark such as ``[[1]]`` in their place, and are put back afterwards.
"""

# Python imports
import re
from collections import Counter
from dataclasses import dataclass, field
from uuid import UUID

# Django imports
from django.utils.html import escape

# Third party imports
from bs4 import BeautifulSoup, Comment, NavigableString, Tag

# Module imports
from plane.utils.ai.dates import calendar_words
from plane.utils.content_validator import validate_html_content

LEFT_OUT = "[left out]"
MAX_CHANGES = 20

BLOCKS = {"p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote"}
SIMPLE_TAGS = BLOCKS | {"strong", "b", "em", "i", "u", "s", "br", "a"}
# Blocks whose text belongs together. A list or quote is looked at piece by piece
TEXT_BLOCKS = ["p", "h1", "h2", "h3", "h4", "h5", "h6", "li"]
# They only carry formatting or attributes, so their text can be worked on
WRAPPERS = {"span", "div", "label", "font", "mark", "sub", "sup"}
DROPPED = {"script", "style", "iframe", "object", "embed", "noscript", "template"}
KINDS = {
    "table": "table", "pre": "code", "code": "code", "image-component": "image", "img": "image",
    "issue-embed-component": "work_item",
}  # fmt: skip

MARK = re.compile(r"\[\[(\d+)\]\]")
LINK = re.compile(r"(?:https?://|www\.)[^\s<>\"']+")
# What people put between the characters of an account or card number: spaces, dots, dashes, or a new line
SPACES = "[ \\t\u00a0\u202f.-]{0,3}"
GAP = rf"{SPACES}(?:\r?\n{SPACES})?"
ACCOUNT_START = re.compile(rf"(?:(?<![A-Za-z0-9])|(?<=IBAN))[A-Za-z]{{2}}[0-9]{{2}}(?={GAP}[A-Za-z0-9])")
ACCOUNT = re.compile(rf"[A-Za-z]{{2}}[0-9]{{2}}(?:{GAP}[A-Za-z0-9]){{11,30}}")
CARD = re.compile(
    rf"(?<![A-Za-z0-9+])(?:[2-6][0-9]{{3}}(?:{GAP}[0-9]{{4}}){{3}}(?:{GAP}[0-9]{{1,3}})?"
    rf"|3[0-9]{{3}}{GAP}[0-9]{{6}}{GAP}[0-9]{{4,5}}"
    "|[2-6](?:[ \u00a0\u202f-]?[0-9]){12,18})(?![0-9])"
)
# Other account numbers have no checksum. Only the word in front tells what they are
ACCOUNT_WORDS = (
    # English, German, French, Spanish, Italian, Portuguese, Dutch and Indonesian
    "account|accounts|acct|a/c|sort code|sort-code|routing|routing number|aba|bank code|konto|kontonummer|konto-nr|kto"
    "|ktonr|blz|bankleitzahl|compte|rib|code banque|code guichet|cuenta|clabe|cbu|conto|conto corrente|c/c|abi|cab"
    "|conta|agência|rekening|rekeningnummer"
    # Polish, Czech, Slovak, Romanian, Turkish and Vietnamese
    "|konta|rachunek|rachunku|účet|účtu|cont|contul|contului|hesap|hesabı|tài khoản|stk"
    # Bulgarian, Russian, Ukrainian and Georgian
    "|сметка|сметката|счёт|счет|счёта|счета|р/с|к/с|бик|рахунок|рахунку|мфо|ანგარიში|ანგარიშის"
)
ACCOUNT_WORDS_CJK = "口座番号|口座|支店番号|账号|帐号|账户|卡号|賬號|帳號|帳戶|卡號|계좌번호|계좌"
NUMBER_WORDS = "number|num|no|nr|nummer|numéro|numero|número|numer|numarası|номер|номери|ნომერი|is|ist|est|es|è|é"
AFTER_WORD = re.compile(
    rf"(?:(?<!\w)(?:{ACCOUNT_WORDS})(?!\w)|(?:{ACCOUNT_WORDS_CJK}))"
    rf"(?:[\s:：.,#№°º=()-]|(?:{NUMBER_WORDS})(?!\w)){{0,8}}"
    # At least six digits, and not a date
    r"(?P<secret>(?!\d{4}-\d\d-\d\d(?!\d))\d(?:[ \u00a0./-]?\d){5,29})(?!\d)",
    re.IGNORECASE,
)
BANK_CODE = re.compile(
    r"(?<!\w)(?i:bic|swift)(?i:[\s:：/()-]|(?:bic|swift|code)(?!\w)){0,6}"
    r"(?P<secret>[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)(?!\w)"
)
# German writes every noun with a capital, so there only two in a row look like a name
GERMAN = {"und", "ist", "sind", "nicht", "der", "die", "das", "wir", "ich", "mit", "für", "auf", "dem", "zu", "ob"}


@dataclass
class Protected:
    html: str = ""
    # What each mark stands for
    parts: dict[str, str] = field(default_factory=dict)
    links: dict[str, str] = field(default_factory=dict)
    # Kinds of things that weren't sent and stay as they were, such as "table"
    kept: list[str] = field(default_factory=list)


def _is_account(text):
    """Whether this is an IBAN, by its own checksum."""
    code = re.sub(r"[^A-Za-z0-9]", "", text).upper()
    if not code.isascii():
        return False
    turned = code[4:] + code[:4]
    return int("".join(str(int(character, 36)) for character in turned)) % 97 == 1


def _is_card(text):
    """Whether this is a card number, by its own checksum."""
    total = 0
    for place, character in enumerate(reversed(re.sub(r"[^0-9]", "", text))):
        digit = int(character) * (2 if place % 2 else 1)
        total += digit - 9 if digit > 9 else digit
    return total % 10 == 0


def _secrets(text):
    """Where bank details start and end in a text."""
    found = []
    for start in ACCOUNT_START.finditer(text):
        match = ACCOUNT.match(text, start.start())
        end = match.end() if match else 0
        # The words after it look like more of it, so step back one word at a time
        while end:
            candidate = text[start.start() : end]
            is_whole = end == len(text) or not text[end].isalnum()
            if len(re.sub(r"[^A-Za-z0-9]", "", candidate)) < 15:
                break
            if is_whole and _is_account(candidate):
                found.append((start.start(), end))
                break
            end -= 1
    spans = [match.span() for match in CARD.finditer(text) if _is_card(match.group())]
    spans += [match.span("secret") for pattern in (AFTER_WORD, BANK_CODE) for match in pattern.finditer(text)]
    for start, end in spans:
        if not any(start < other_end and other_start < end for other_start, other_end in found):
            found.append((start, end))
    return sorted(found)


def mask(text):
    """The text without account and card numbers."""
    for start, end in reversed(_secrets(text)):
        text = text[:start] + LEFT_OUT + text[end:]
    return text


def protect(html):
    soup = BeautifulSoup(html or "", "html.parser")
    protected = Protected()

    def hold(node, content, kind=None):
        number = str(len(protected.parts) + 1)
        protected.parts[number] = content
        if kind and kind not in protected.kept:
            protected.kept.append(kind)
        node.replace_with(NavigableString(f"[[{number}]]"))

    def walk(parent):
        for node in list(parent.children):
            if isinstance(node, Comment):
                node.extract()
            elif isinstance(node, NavigableString):
                _hold_in_text(node, protected)
            elif isinstance(node, Tag):
                walk_tag(node)

    def walk_tag(tag):
        is_checklist = tag.get("data-type") == "taskList"
        is_special = is_checklist or tag.get("data-block-type")
        if tag.name in DROPPED:
            tag.decompose()
        elif tag.name == "mention-component":
            hold(tag, str(tag))
        elif not is_special and tag.name in SIMPLE_TAGS | WRAPPERS:
            if tag.name in TEXT_BLOCKS and _has_split_secret(tag):
                inside = tag.decode_contents()
                tag.clear()
                tag.attrs = {}
                tag.append(NavigableString(""))
                hold(tag.contents[0], inside)
                return
            walk(tag)
            href = tag.get("href")
            tag.attrs = {}
            if tag.name in WRAPPERS:
                tag.unwrap()
            elif tag.name == "a" and href:
                number = f"#{len(protected.links) + 1}"
                protected.links[number] = href
                tag["href"] = number
        else:
            hold(tag, str(tag), "checklist" if is_checklist else KINDS.get(tag.name, "block"))

    walk(soup)
    protected.html = str(soup)
    return protected


def _hold_in_text(node, protected):
    """Swap bank details, and text that looks like a mark of ours, for marks."""
    text = str(node)
    spans = _secrets(text) + [match.span() for match in MARK.finditer(text)]
    if not spans:
        return
    pieces, position = [], 0
    for start, end in sorted(spans):
        number = str(len(protected.parts) + 1)
        protected.parts[number] = escape(text[start:end])
        pieces += [text[position:start], f"[[{number}]]"]
        position = end
    node.replace_with(NavigableString("".join(pieces) + text[position:]))


def _has_split_secret(block):
    """An account number that's partly bold can only be seen in the text as a whole."""
    in_pieces = sum(len(_secrets(str(text))) for text in block.find_all(string=True))
    return len(_secrets(block.get_text())) > in_pieces


def has_text(protected):
    """Whether there's a word to work on."""
    return any(character.isalnum() for character in MARK.sub("", plain(protected.html)))


def restore(answer_html, protected):
    """The answer as clean HTML with everything put back, and what the model lost on the way."""
    soup = BeautifulSoup(answer_html or "", "html.parser")
    for comment in soup.find_all(string=lambda text: isinstance(text, Comment)):
        comment.extract()
    used_links = set()
    for tag in soup.find_all(True):
        if tag.name in DROPPED:
            tag.decompose()
        elif not tag.decomposed:
            href = tag.get("href")
            tag.attrs = {}
            if tag.name == "a" and href in protected.links:
                used_links.add(href)
                tag["href"] = protected.links[href]
                tag["target"] = "_blank"
            elif tag.name == "a" or tag.name not in SIMPLE_TAGS:
                tag.unwrap()
    used = set()

    def put_back(match):
        number = match.group(1)
        if number in used or number not in protected.parts:
            return ""
        used.add(number)
        return protected.parts[number]

    _free_blocks(soup, protected)
    # Marks hold no HTML characters, so they look the same in the written-out HTML
    html = MARK.sub(put_back, str(soup))
    lost = [_describe(part) for number, part in protected.parts.items() if number not in used]
    lost += [{"kind": "link", "text": href} for number, href in protected.links.items() if number not in used_links]
    return validate_html_content(html)[2] or "", lost


def _free_blocks(soup, protected):
    """Move the mark of a table or image out of a paragraph, where it can't be."""
    for block in soup.find_all(["p", "h1", "h2", "h3", "h4", "h5", "h6"]):
        numbers = [
            number
            for number in MARK.findall(block.get_text())
            if re.match(r"<(?!mention|code|img)", protected.parts.get(number, ""))
        ]
        if not numbers:
            continue
        for text in block.find_all(string=MARK):
            kept = MARK.sub(lambda match: "" if match.group(1) in numbers else match.group(), str(text))
            text.replace_with(NavigableString(kept))
        block.insert_after(NavigableString("".join(f"[[{number}]]" for number in dict.fromkeys(numbers))))
        if not block.get_text(strip=True):
            block.decompose()


def _describe(part):
    soup = BeautifulSoup(part, "html.parser")
    mention = soup.find("mention-component")
    if mention:
        return {"kind": "mention", "text": mention.get("entity_identifier", "")}
    first = soup.find(True)
    if first is None:
        return {"kind": "text", "text": soup.get_text()}
    kind = "checklist" if first.get("data-type") == "taskList" else KINDS.get(first.name, "block")
    return {"kind": kind, "text": soup.get_text(" ", strip=True)[:80]}


def plain(html, names=None):
    """The words of some HTML, a line per block. ``names`` tells who a mention is."""
    soup = BeautifulSoup(html or "", "html.parser")
    for tag in soup.find_all(DROPPED):
        tag.decompose()
    for tag in soup.find_all("mention-component"):
        name = (names or {}).get(tag.get("entity_identifier"))
        tag.replace_with(f"@{name}" if name else "")
    for tag in soup.find_all("br"):
        tag.replace_with("\n")
    for tag in soup.find_all([*BLOCKS, "tr", "pre", "div"]):
        tag.insert_after("\n")
    lines = (" ".join(line.split()) for line in soup.get_text().split("\n"))
    return "\n".join(line for line in lines if line)


def mentioned_ids(html):
    """Ids of the people mentioned in some HTML."""
    if "mention-component" not in (html or ""):
        return set()
    found = set()
    for tag in BeautifulSoup(html, "html.parser").find_all("mention-component"):
        try:
            found.add(UUID(tag.get("entity_identifier", "")))
        except ValueError:
            continue
    return found


def digits(text):
    """How often each group of digits is in a text. 1,000.50 and 1.000,50 are the same, and so are 08 and 8."""
    return Counter(group.lstrip("0") or "0" for group in re.findall(r"\d+", text))


def links(text):
    return Counter(link.rstrip(".,;:!?)") for link in LINK.findall(text))


def names_in(text):
    """What looks like a name: words with a capital inside a sentence. The first word always has one."""
    is_german = len(GERMAN & set(re.findall(r"\w+", text))) > 1
    found = []
    for sentence in re.split(r"(?<=[.!?:;])\s+|\n+", text):
        run = []
        for match in list(re.finditer(r"[^\W\d_]\w*", sentence))[1:]:
            word = match.group()
            is_name = word[0].isupper() and word != "I" and word.lower() not in calendar_words()
            if run and is_name and re.fullmatch(r"[ \u00a0'\u2019&-]{1,3}", sentence[run[-1][1] : match.start()]):
                run[-1] = (run[-1][0], match.end())
            elif is_name:
                run.append((match.start(), match.end()))
        found += [sentence[first:last] for first, last in run]
    if is_german:
        found = [name for name in found if " " in name]
    return list(dict.fromkeys(found))


def find_name(name, text, flags=re.IGNORECASE):
    """Where a name is in a text as whole words. Scripts without capitals put no space around one."""
    has_case = name.lower() != name.upper()
    edge = (r"(?<!\w)", r"(?!\w)") if has_case else ("", "")
    return re.search(rf"{edge[0]}{re.escape(name)}{edge[1]}", text, flags)


def _lost_names(old, new, names):
    """Names of the old text that the new one doesn't have, in the order of the old one."""
    lost = {}
    for name in names:
        match = find_name(name, old) if name.strip() else None
        if match and not find_name(name, new):
            lost[match.start()] = max(lost.get(match.start(), ""), match.group(), key=len)
    spans = [(start, start + len(name)) for start, name in lost.items()]
    # "Bergmann" says nothing on top of "Hanna Bergmann"
    return [
        name
        for start, name in sorted(lost.items())
        if not any(first <= start and start + len(name) < last or first < start < last for first, last in spans)
    ]


def changes(old, new, names=()):
    """Numbers, links and names that aren't the same anymore. ``names`` are the ones in the old text."""
    found = []
    for kind, before, after in (
        ("number", digits(LINK.sub("", old)), digits(LINK.sub("", new))),
        ("link", links(old), links(new)),
    ):
        found += [{"kind": kind, "text": text, "is_new": False} for text in before - after]
        found += [{"kind": kind, "text": text, "is_new": True} for text in after - before]
    found += [{"kind": "name", "text": name, "is_new": False} for name in _lost_names(old, new, names)]
    return found[:MAX_CHANGES]


def paragraphs(text):
    """Plain text as paragraphs. Nothing in it becomes a link or a tag."""
    blocks = re.split(r"\n\s*\n", (text or "").replace("\r\n", "\n"))
    return "".join(f"<p>{escape(block.strip())}</p>".replace("\n", "<br>") for block in blocks if block.strip())
