# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Dates and choices inside a message, in the language its text was written in: the one of the rule's owner."""

# Django imports
from django.utils import formats, translation

ENGLISH = "en"
# Languages Django calls something else than the app does
NAMES = {"ua": "uk", "ka-ge": "ka", "tr-TR": "tr", "vi-VN": "vi", "zh-CN": "zh-hans", "zh-TW": "zh-hant"}
# The same words as on screen, from ``choice`` in the app's own texts
CHOICES = {
    "bg": {
        "urgent": "Спешен",
        "high": "Висок",
        "medium": "Среден",
        "low": "Нисък",
        "none": "Няма",
        "on_track": "По план",
        "at_risk": "В риск",
        "off_track": "Извън плана",
    },
    "cs": {
        "urgent": "Naléhavá",
        "high": "Vysoká",
        "medium": "Střední",
        "low": "Nízká",
        "none": "Žádná",
        "on_track": "Podle plánu",
        "at_risk": "V ohrožení",
        "off_track": "Mimo plán",
    },
    "de": {
        "urgent": "Dringend",
        "high": "Hoch",
        "medium": "Mittel",
        "low": "Niedrig",
        "none": "Keine",
        "on_track": "Im Plan",
        "at_risk": "Gefährdet",
        "off_track": "Nicht im Plan",
    },
    "es": {
        "urgent": "Urgente",
        "high": "Alta",
        "medium": "Media",
        "low": "Baja",
        "none": "Ninguna",
        "on_track": "En buen camino",
        "at_risk": "En riesgo",
        "off_track": "Con problemas",
    },
    "fr": {
        "urgent": "Urgent",
        "high": "Haute",
        "medium": "Moyenne",
        "low": "Basse",
        "none": "Aucune",
        "on_track": "En bonne voie",
        "at_risk": "À risque",
        "off_track": "En difficulté",
    },
    "id": {
        "urgent": "Mendesak",
        "high": "Tinggi",
        "medium": "Sedang",
        "low": "Rendah",
        "none": "Tidak ada",
        "on_track": "Sesuai rencana",
        "at_risk": "Berisiko",
        "off_track": "Bermasalah",
    },
    "it": {
        "urgent": "Urgente",
        "high": "Alta",
        "medium": "Media",
        "low": "Bassa",
        "none": "Nessuna",
        "on_track": "Procede bene",
        "at_risk": "A rischio",
        "off_track": "In difficoltà",
    },
    "ja": {
        "urgent": "緊急",
        "high": "高",
        "medium": "中",
        "low": "低",
        "none": "なし",
        "on_track": "順調",
        "at_risk": "リスクあり",
        "off_track": "難航中",
    },
    "ka-ge": {
        "urgent": "გადაუდებელი",
        "high": "მაღალი",
        "medium": "საშუალო",
        "low": "დაბალი",
        "none": "არცერთი",
        "on_track": "გეგმის მიხედვით",
        "at_risk": "რისკის ქვეშ",
        "off_track": "გეგმას ასცდა",
    },
    "ko": {
        "urgent": "긴급",
        "high": "높음",
        "medium": "중간",
        "low": "낮음",
        "none": "없음",
        "on_track": "순조로움",
        "at_risk": "지연 우려",
        "off_track": "문제 있음",
    },
    "nl": {
        "urgent": "Urgent",
        "high": "Hoog",
        "medium": "Gemiddeld",
        "low": "Laag",
        "none": "Geen",
        "on_track": "Op schema",
        "at_risk": "Loopt risico",
        "off_track": "Niet op schema",
    },
    "pl": {
        "urgent": "Pilny",
        "high": "Wysoki",
        "medium": "Średni",
        "low": "Niski",
        "none": "Brak",
        "on_track": "Zgodnie z planem",
        "at_risk": "Zagrożony",
        "off_track": "Niezgodnie z planem",
    },
    "pt-BR": {
        "urgent": "Urgente",
        "high": "Alta",
        "medium": "Média",
        "low": "Baixa",
        "none": "Nenhuma",
        "on_track": "No caminho certo",
        "at_risk": "Em risco",
        "off_track": "Com problemas",
    },
    "ro": {
        "urgent": "Urgentă",
        "high": "Ridicată",
        "medium": "Medie",
        "low": "Scăzută",
        "none": "Niciuna",
        "on_track": "Pe drumul cel bun",
        "at_risk": "Cu riscuri",
        "off_track": "Cu probleme",
    },
    "ru": {
        "urgent": "Срочный",
        "high": "Высокий",
        "medium": "Средний",
        "low": "Низкий",
        "none": "Нет",
        "on_track": "По плану",
        "at_risk": "Под угрозой",
        "off_track": "Не по плану",
    },
    "sk": {
        "urgent": "Naliehavá",
        "high": "Vysoká",
        "medium": "Stredná",
        "low": "Nízka",
        "none": "Žiadna",
        "on_track": "Podľa plánu",
        "at_risk": "V ohrození",
        "off_track": "Mimo plánu",
    },
    "tr-TR": {
        "urgent": "Acil",
        "high": "Yüksek",
        "medium": "Orta",
        "low": "Düşük",
        "none": "Yok",
        "on_track": "Yolunda",
        "at_risk": "Risk altında",
        "off_track": "Yolunda değil",
    },
    "ua": {
        "urgent": "Терміновий",
        "high": "Високий",
        "medium": "Середній",
        "low": "Низький",
        "none": "Немає",
        "on_track": "За планом",
        "at_risk": "Під загрозою",
        "off_track": "Не за планом",
    },
    "vi-VN": {
        "urgent": "Khẩn cấp",
        "high": "Cao",
        "medium": "Trung bình",
        "low": "Thấp",
        "none": "Không có",
        "on_track": "Đúng tiến độ",
        "at_risk": "Có nguy cơ",
        "off_track": "Gặp vấn đề",
    },
    "zh-CN": {
        "urgent": "紧急",
        "high": "高",
        "medium": "中",
        "low": "低",
        "none": "无",
        "on_track": "进展顺利",
        "at_risk": "有风险",
        "off_track": "遇到问题",
    },
    "zh-TW": {
        "urgent": "緊急",
        "high": "高",
        "medium": "中",
        "low": "低",
        "none": "無",
        "on_track": "進展順利",
        "at_risk": "有風險",
        "off_track": "遇到問題",
    },
}


def short_date(day, language=ENGLISH):
    """22 Dec 2026"""
    if not day:
        return ""
    if language not in CHOICES:
        return f"{day.day} {day:%b %Y}"
    with translation.override(NAMES.get(language, language)):
        return formats.date_format(day, "DATE_FORMAT")


def choice_name(value, language=ENGLISH):
    """A choice as people read it: "at_risk" is "At risk"."""
    return CHOICES.get(language, {}).get(value) or str(value or "").replace("_", " ").capitalize()
