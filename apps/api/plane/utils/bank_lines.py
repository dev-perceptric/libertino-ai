# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which invoice a line of a bank statement is probably for. It only suggests: someone looks, and presses the button."""

# Python imports
import hashlib
import re
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from uuid import UUID

# Shorter words are in too many texts to say anything
WORD_LETTERS = 4


@dataclass(frozen=True)
class BankLine:
    day: date
    amount: Decimal
    text: str


@dataclass(frozen=True)
class OpenInvoice:
    id: UUID
    number: str
    client_name: str
    left: Decimal


@dataclass(frozen=True)
class Match:
    invoice_id: UUID
    amount: Decimal
    # What gave it away: its number, the name of the client with the amount, or only the amount
    why: str


def fingerprint(line: BankLine, nth: int = 1) -> str:
    """The same for a line that's pasted again, however it was wrapped.

    A statement can have equal lines, when someone paid the same twice on a day. ``nth`` tells those apart.
    """
    text = "".join(line.text.split()).lower()
    again = f"|{nth}" if nth > 1 else ""
    return hashlib.sha256(f"{line.day.isoformat()}|{line.amount:.2f}|{text}{again}".encode()).hexdigest()


def count_equal(lines: Sequence[BankLine]) -> list[int]:
    """For each line the how manyth it is of the ones that are equal to it."""
    seen: Counter[str] = Counter()
    found = []
    for line in lines:
        mark = fingerprint(line)
        seen[mark] += 1
        found.append(seen[mark])
    return found


def _plain(text) -> str:
    return re.sub(r"[\s\-]", "", text).lower()


def _number_pattern(number) -> re.Pattern:
    """Finds "inv 0042" for INV-0042, and doesn't find it in INV-00421."""
    signs = [re.escape(sign) for sign in _plain(number)]
    before = r"(?<!\d)" if signs and _plain(number)[0].isdigit() else ""
    return re.compile(before + r"[\s\-]*".join(signs) + r"(?!\d)", re.IGNORECASE)


def _words(text) -> set[str]:
    return {word for word in re.findall(r"[^\W\d_]+", text.lower()) if len(word) >= WORD_LETTERS}


def match_lines(lines: Sequence[BankLine], invoices: Sequence[OpenInvoice]) -> list[list[Match]]:
    """For each line the invoices it's probably for, or nothing when that would be a guess."""
    numbers = [(invoice, _plain(invoice.number), _number_pattern(invoice.number)) for invoice in invoices]
    names = {invoice.id: _words(invoice.client_name) for invoice in invoices}
    found: list[list[Match]] = [[] for _ in lines]
    # An invoice that has a line isn't suggested for another one because of its amount
    taken, named = set(), set()
    for index, line in enumerate(lines):
        text = _plain(line.text)
        by_number = [
            invoice for invoice, plain, pattern in numbers if plain and plain in text and pattern.search(line.text)
        ]
        if by_number:
            named.add(index)
        if len(by_number) == 1:
            found[index] = [Match(by_number[0].id, line.amount, "number")]
        elif by_number and sum(invoice.left for invoice in by_number) == line.amount:
            found[index] = [Match(invoice.id, invoice.left, "number") for invoice in by_number]
        taken.update(match.invoice_id for match in found[index])
    for why in ("name", "amount"):
        for index, line in enumerate(lines):
            if index in named or found[index]:
                continue
            same = [invoice for invoice in invoices if invoice.left == line.amount and invoice.id not in taken]
            if why == "name":
                words = _words(line.text)
                same = [invoice for invoice in same if names[invoice.id] & words]
            if len(same) == 1:
                found[index] = [Match(same[0].id, line.amount, why)]
                taken.add(same[0].id)
    return found
