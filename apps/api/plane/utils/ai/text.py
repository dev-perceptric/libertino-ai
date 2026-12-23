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
# One space or dash between the characters of an account or card number
GAP = "[ \u00a0\u202f-]?"
ACCOUNT_START = re.compile(r"(?<![A-Za-z0-9])[A-Za-z]{2}[0-9]{2}(?=" + GAP + "[A-Za-z0-9])")
ACCOUNT = re.compile(rf"[A-Za-z]{{2}}[0-9]{{2}}(?:{GAP}[A-Za-z0-9]){{11,30}}")
CARD = re.compile(rf"(?<![A-Za-z0-9+])[2-6](?:{GAP}[0-9]){{12,18}}(?![0-9])")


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
    for match in CARD.finditer(text):
        if _is_card(match.group()) and not any(start <= match.start() < end for start, end in found):
            found.append(match.span())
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


def changes(old, new, names=()):
    """Numbers, links and names that aren't the same anymore. ``names`` are the ones in the old text."""
    found = []
    for kind, before, after in (
        ("number", digits(LINK.sub("", old)), digits(LINK.sub("", new))),
        ("link", links(old), links(new)),
    ):
        found += [{"kind": kind, "text": text} for text in [*(before - after), *(after - before)]]
    lower_old, lower_new = old.casefold(), new.casefold()
    found += [
        {"kind": "name", "text": name}
        for name in dict.fromkeys(names)
        if name.strip() and name.casefold() in lower_old and name.casefold() not in lower_new
    ]
    return found[:MAX_CHANGES]


def paragraphs(text):
    """Plain text as paragraphs. Nothing in it becomes a link or a tag."""
    blocks = re.split(r"\n\s*\n", (text or "").replace("\r\n", "\n"))
    return "".join(f"<p>{escape(block.strip())}</p>".replace("\n", "<br>") for block in blocks if block.strip())
