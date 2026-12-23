# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Days as people write them, in the languages of the app."""

# Python imports
import re
from functools import lru_cache

# Django imports
from django.utils import translation
from django.utils.dates import MONTHS, MONTHS_3, MONTHS_ALT, WEEKDAYS

# The languages of the app, as Django calls them
DJANGO_LANGUAGES = {
    "bg": "bg", "cs": "cs", "de": "de", "en": "en", "es": "es", "fr": "fr", "id": "id", "it": "it", "ja": "ja",
    "ka-ge": "ka", "ko": "ko", "nl": "nl", "pl": "pl", "pt-BR": "pt-br", "ro": "ro", "ru": "ru", "sk": "sk",
    "tr-TR": "tr", "ua": "uk", "vi-VN": "vi", "zh-CN": "zh-hans", "zh-TW": "zh-hant",
}  # fmt: skip


@lru_cache(maxsize=None)
def _month_names(month):
    """What a month is called in all of them, short names and the forms that go with a day included."""
    names = set()
    for language in DJANGO_LANGUAGES.values():
        with translation.override(language):
            names |= {str(rows[month]).strip(".") for rows in (MONTHS, MONTHS_3, MONTHS_ALT)}
    return names


@lru_cache(maxsize=None)
def calendar_words():
    """Every month and weekday, in small letters."""
    words = {name for month in MONTHS for name in _month_names(month)}
    for language in DJANGO_LANGUAGES.values():
        with translation.override(language):
            words |= {str(name) for name in WEEKDAYS.values()}
    return {word.lower() for word in words}


@lru_cache(maxsize=512)
def _pattern(day):
    names = "|".join(re.escape(name) for name in sorted(_month_names(day.month), key=len, reverse=True))
    word = rf"(?:{names})\w{{0,2}}\.?"
    d, m, long_year = f"0?{day.day}", f"0?{day.month}", str(day.year)
    year = f"(?:{long_year}|{long_year[2:]})"
    ways = (
        rf"{long_year}[-./]{m}[-./]{d}",
        rf"{d}[-./] ?{m}(?:[-./] ?{year})?",
        rf"{m}/{d}(?:/{year})?",
        # 2026年12月23日, 2026년 12월 23일
        rf"(?:{long_year}\s?[年년]\s?)?{m}\s?[月월]\s?{d}(?=\s?[日號号일])",
        rf"{d} tháng {m}(?:,? (?:năm )?{long_year})?",
        rf"(?:{long_year}\s\w+\s)?{d}(?:\.|º|-?\w{{1,3}})?\s(?:(?:of|de|d')\s?)?{word}(?:,?\s(?:del?\s)?{long_year})?",
        rf"{word}\s{d}(?:st|nd|rd|th)?(?:,?\s{long_year})?",
        rf"{word}\s(?:del?\s)?{long_year}",
    )
    return re.compile(rf"(?<!\w)(?:{'|'.join(ways)})(?!\d)", re.IGNORECASE)


def without_days(text, days):
    """The text without these days, however they're written."""
    for day in days:
        text = _pattern(day).sub(" ", text)
    return text
