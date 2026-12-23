# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Numbers a model wrote as words, in the languages of the app.

Words that mostly mean something else are left out: "ein" and "une" are also articles, and "nouă" is also "new".
Words for first, second and third aren't numbers of things, so they aren't here either.
"""

# Python imports
import re
from functools import lru_cache

# "One" as a number. "This one" and "one of them" don't count anything
_ENGLISH_ONE = r"(?<!this )(?<!that )(?<!the )(?<!each )(?<!every )(?<!any )(?<!no )(?<!new )one(?! of\b| another\b)"
_GERMAN_ONES = "zwei|drei|vier|fünf|sechs|sieben|acht|neun"
_GERMAN_TENS = "zwanzig|dreißig|dreissig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig"
_ITALIAN_TENS = "vent|trent|quarant|cinquant|sessant|settant|ottant|novant"
_ITALIAN_ONES = "due|tre|tré|quattro|cinque|sei|sette|nove"

# Each is a whole word. In a list, "a|b" are two words
_WORDS = {
    "bg": (
        r"две|два|двама|три|трима|четири|пет|шест|седем|осем|девет|десет|\w+надесет|\w+найсет|двайсет|трийсет"
        r"|\w+десет|сто|двеста|триста|хиляда|хиляди"
    ),
    "cs": (
        r"jeden|jedna|jedno|dva|dvě|dvou|tři|tří|třech|čtyři|čtyř|čtyřech|pět|pěti|šest|šesti|sedm|sedmi|osm|osmi"
        r"|devět|devíti|deset|deseti|\w+náct|\w+nácti|dvacet|dvaceti|třicet|třiceti|čtyřicet|čtyřiceti|\w+desát"
        r"|\w+desáti|sto|stovka|stovky|tisíc|tisíce"
    ),
    "de": (
        rf"eins|{_GERMAN_ONES}|zehn|elf|zwölf|(?:drei|vier|fünf|sech|sieb|acht|neun)zehn|{_GERMAN_TENS}"
        rf"|(?:ein|{_GERMAN_ONES})und(?:{_GERMAN_TENS})|\w*hundert|\w*tausend|dutzend"
    ),
    "en": (
        rf"{_ENGLISH_ONE}|zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty"
        r"|fifty|sixty|seventy|eighty|ninety|dozen|dozens|hundred|hundreds|thousand|thousands|million"
    ),
    "es": (
        r"dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\w+|veinte|veinti\w+"
        r"|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|cientos|mil|docena|docenas"
    ),
    "fr": (
        r"deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|vingts|trente"
        r"|quarante|cinquante|soixante|cent|cents|mille|dizaine|douzaine|quinzaine|vingtaine"
    ),
    "id": (
        r"satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|belas|puluh|puluhan|seratus|ratus"
        r"|seribu|ribu"
    ),
    "it": (
        rf"due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici"
        rf"|diciassette|diciotto|diciannove|(?:{_ITALIAN_TENS})(?:uno|otto)|venti(?:{_ITALIAN_ONES})?"
        rf"|(?:{_ITALIAN_TENS})a(?:{_ITALIAN_ONES})?|cento|duecento|mille|decina|dozzina"
    ),
    "ka-ge": (
        r"ორი|ორ|სამი|სამ|ოთხი|ოთხ|ხუთი|ხუთ|ექვსი|ექვს|შვიდი|შვიდ|რვა|ცხრა|ათი|ათ|თერთმეტ[ი]?|თორმეტ[ი]?|ცამეტ[ი]?"
        r"|თოთხმეტ[ი]?|თხუთმეტ[ი]?|თექვსმეტ[ი]?|ჩვიდმეტ[ი]?|თვრამეტ[ი]?|ცხრამეტ[ი]?|ოცი|ოც|\w*ოცდა\w+|ორმოც[ი]?"
        r"|სამოც[ი]?|ოთხმოც[ი]?|ასი|ათასი"
    ),
    "nl": (
        r"één|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|dertien|veertien|vijftien|zestien|zeventien"
        r"|achttien|negentien|twintig|dertig|veertig|vijftig|zestig|zeventig|tachtig|negentig"
        r"|\w+(?:ën|en)(?:twintig|dertig|veertig|vijftig|zestig|zeventig|tachtig|negentig)|honderd|duizend|dozijn"
    ),
    "pl": (
        r"jeden|jedna|jedno|dwa|dwie|dwaj|dwóch|dwu|trzy|trzej|trzech|cztery|czterej|czterech|pięć|pięciu|sześć"
        r"|sześciu|siedem|siedmiu|osiem|ośmiu|dziewięć|dziewięciu|dziesięć|dziesięciu|\w+naście|\w+nastu"
        r"|\w+dzieścia|\w+dziestu|\w+dzieści|\w+dziesiąt|\w+dziesięciu|sto|stu|dwieście|tysiąc|tysiące|tysięcy|tuzin"
    ),
    "pt-BR": (
        r"dois|duas|três|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis"
        r"|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento"
        r"|mil|dúzia|dúzias|dezena|dezenas"
    ),
    "ro": (
        r"doi|două|trei|patru|cinci|șase|şase|șapte|şapte|opt|zece|\w+sprezece|douăzeci|treizeci|\w+zeci|o sută|sute"
        r"|o mie|mii|duzină"
    ),
    "ru": (
        r"один|одна|одно|два|две|двух|двое|три|трёх|трех|трое|четыре|четырёх|четырех|пять|пяти|шесть|шести|семь|семи"
        r"|восемь|восьми|девять|девяти|десять|десяти|\w+надцать|\w+надцати|двадцать|двадцати|тридцать|тридцати|сорок"
        r"|\w+десят|\w+десяти|девяносто|сто|тысяча|тысячи|тысяч|дюжина"
    ),
    "sk": (
        r"jeden|jedna|jedno|dva|dve|dvaja|dvoch|tri|traja|troch|štyri|štyria|štyroch|päť|piati|piatich|šesť|šiesti"
        r"|šiestich|sedem|siedmi|siedmich|osem|ôsmi|ôsmich|deväť|deviati|deviatich|desať|desiati|desiatich|\w+násť"
        r"|\w+nástich|dvadsať|tridsať|štyridsať|\w+desiat|sto|tisíc"
    ),
    "tr-TR": (
        r"iki|ikisi|üç|üçü|dört|dördü|beş|beşi|altı|altısı|yedi|yedisi|sekiz|sekizi|dokuz|dokuzu|on|yirmi|otuz|kırk"
        r"|elli|altmış|yetmiş|seksen|doksan|yüz|bin|düzine"
    ),
    "ua": (
        r"один|одна|одне|два|дві|двох|двоє|три|трьох|троє|чотири|чотирьох|п'ять|п'яти|шість|шести|сім|семи|вісім"
        r"|восьми|дев'ять|дев'яти|десять|десяти|\w+надцять|\w+надцяти|двадцять|двадцяти|тридцять|тридцяти|сорок"
        r"|[\w']+десят|[\w']+десяти|дев'яносто|сто|тисяча|тисячі|тисяч"
    ),
    "vi-VN": (
        # On its own "năm" is mostly a year
        r"hai|ba|bốn|sáu|bảy|tám|chín|mười|mươi|trăm|nghìn|ngàn|chục|tá"
        r"|năm(?= (?:trang|ngày|tuần|tháng|mục|việc|công việc|hạng mục|nhiệm vụ|giờ|người|yêu cầu|bài|bản|ảnh)\b)"
    ),
}  # fmt: skip

# These languages put no space around a word, so only a number with something to count is one
_CJK_NUMBER = "(?:[二三四五六七八九两兩百千万萬〇]|[一二三四五六七八九]?十[一二三四五六七八九]?)+"
_CHINESE = (
    f"{_CJK_NUMBER}(?:多)?"
    "(?:个|個|页|頁|项|項|天|日|周|週|月|年|名|人|位|件|次|张|張|条|條|小时|小時|分钟|分鐘|份|处|處|种|種|篇|元)"
)
_JAPANESE = f"{_CJK_NUMBER}(?:つ|個|件|ページ|日|週|か月|ヶ月|カ月|年|名|人|回|枚|点|時間|分間|項目|本|社|円)"
_KOREAN = (
    r"(?<!\w)(?:(?:열|스물|서른|마흔|쉰)\s?)?(?:두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무)\s?"
    r"(?:개|건|명|달|시간|페이지|가지|번|곳|장|편|주)"
    r"|(?<!\w)[이삼사오육칠팔구]?[십백천][일이삼사오육칠팔구십]*\s?(?:일|주|개월|건|명|페이지|개|년|원|퍼센트)"
    r"|(?<!\w)[삼사오육칠팔구]\s?(?:개월|주일|퍼센트|페이지)"
)
_PATTERNS = {"ja": _JAPANESE, "zh-CN": _CHINESE, "zh-TW": _CHINESE, "ko": _KOREAN}


@lru_cache(maxsize=None)
def _pattern(language):
    if language in _PATTERNS:
        return re.compile(_PATTERNS[language])
    if language in _WORDS:
        return re.compile(rf"(?<![\w'])(?:{_WORDS[language]})(?![\w'])")
    return None


def number_words(text, language):
    """The numbers in a text that are written as words, in small letters."""
    pattern = _pattern(language)
    if not pattern:
        return set()
    # Turkish has two kinds of i, and Ukrainian three kinds of apostrophe
    text = text.replace("İ", "i").replace("\u2019", "'").replace("\u02bc", "'").lower()
    return {match.group().strip() for match in pattern.finditer(text)}
