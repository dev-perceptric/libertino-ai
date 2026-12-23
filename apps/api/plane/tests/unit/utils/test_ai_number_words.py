# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Numbers written as words, in each language of the app."""

import pytest

from plane.utils.ai.number_words import number_words
from plane.utils.ai.writing import LANGUAGES

pytestmark = pytest.mark.unit

# What has a number in it, and what only looks like it
SENTENCES = {
    "bg": ("Дванадесет страници са готови.", "Една страница е готова за петък."),
    "cs": ("Pět stránek je hotových.", "Stránka je opět hotová."),
    "de": ("Fünfundzwanzig Seiten sind fertig.", "Eine Seite ist fertig, wir achten darauf."),
    "en": ("Twenty-three pages are done.", "This one is often done, and one of them is late."),
    "es": ("Quedan veintidós páginas.", "Una página está lista, no se detuvo."),
    "fr": ("Il reste douze pages.", "Une page est prête, la dixième aussi."),
    "id": ("Dua belas halaman selesai.", "Semua halaman selesai."),
    "it": ("Ventidue pagine sono pronte.", "Una pagina è pronta, il vento cambia."),
    "ja": ("十二件が完了しました。", "一部は十分に完了しました。"),
    "ka-ge": ("თორმეტი გვერდი მზადაა.", "გვერდი მზადაა."),
    "ko": ("다섯 개가 완료되었습니다.", "이 일은 완료되었습니다."),
    "nl": ("Drieëntwintig pagina's zijn klaar.", "Een pagina is klaar."),
    "pl": ("Dwanaście stron jest gotowych.", "Ten projekt ma stopkę."),
    "pt-BR": ("Faltam doze páginas.", "Uma página está pronta."),
    "ro": ("Douăsprezece pagini sunt gata.", "O pagină nouă este gata."),
    "ru": ("Двадцать пять страниц готовы.", "Страница готова к пятнице."),
    "sk": ("Päť stránok je hotových.", "Stránka je opäť hotová."),
    "tr-TR": ("On iki sayfa hazır.", "Bir sayfa hazır, bu konuda."),
    "ua": ("П\u2019ять сторінок готові.", "Сторінка готова до п\u2019ятниці."),
    "vi-VN": ("Năm trang đã xong.", "Trang này xong trong năm nay."),
    "zh-CN": ("五个页面已完成。", "一些页面已完成，十分顺利。"),
    "zh-TW": ("十二個頁面已完成。", "一些頁面已完成，十分順利。"),
}


def test_every_language_is_here():
    assert set(SENTENCES) == set(LANGUAGES)


@pytest.mark.parametrize("language", SENTENCES)
def test_numbers_in_words(language):
    has_number, has_none = SENTENCES[language]
    assert number_words(has_number, language)
    assert not number_words(has_none, language)


def test_which_words():
    assert number_words("Three pages, then THREE more and four", "en") == {"three", "four"}
    assert number_words("Three pages", "xx") == set()
