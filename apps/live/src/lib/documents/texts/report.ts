/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TDocumentLanguage } from "../format";

export type TReportTexts = {
  /** Has `{date}` */
  as_of: string;
  filters: string;
  /** Has `{seen}` and `{all}` */
  scope: string;
  /** Has `{count}` */
  more: string;
  nothing: string;
};

/** The words around a report. Its own words, such as the names of columns, come along with it. */
export const REPORT_TEXTS: Record<TDocumentLanguage, TReportTexts> = {
  en: {
    as_of: "As of {date}",
    filters: "Filters",
    scope: "You see {seen} of {all} projects.",
    more: "And {count} more",
    nothing: "Nothing in this period.",
  },
  fr: {
    as_of: "Au {date}",
    filters: "Filtres",
    scope: "Vous voyez {seen} projets sur {all}.",
    more: "Et {count} de plus",
    nothing: "Rien sur cette période.",
  },
  es: {
    as_of: "A fecha de {date}",
    filters: "Filtros",
    scope: "Ves {seen} de {all} proyectos.",
    more: "Y {count} más",
    nothing: "Nada en este período.",
  },
  ja: {
    as_of: "{date} 時点",
    filters: "フィルター",
    scope: "{all} 件中 {seen} 件のプロジェクトを表示しています。",
    more: "ほか {count} 件",
    nothing: "この期間には何もありません。",
  },
  "zh-CN": {
    as_of: "截至 {date}",
    filters: "筛选条件",
    scope: "您能看到 {all} 个项目中的 {seen} 个。",
    more: "还有 {count} 项",
    nothing: "此期间没有内容。",
  },
  "zh-TW": {
    as_of: "截至 {date}",
    filters: "篩選條件",
    scope: "您可以看到 {all} 個專案中的 {seen} 個。",
    more: "還有 {count} 項",
    nothing: "此期間沒有內容。",
  },
  ru: {
    as_of: "По состоянию на {date}",
    filters: "Фильтры",
    scope: "Вы видите проекты: {seen} из {all}.",
    more: "И ещё {count}",
    nothing: "За этот период ничего нет.",
  },
  it: {
    as_of: "Al {date}",
    filters: "Filtri",
    scope: "Vedi {seen} progetti su {all}.",
    more: "E altri {count}",
    nothing: "Niente in questo periodo.",
  },
  cs: {
    as_of: "Stav k {date}",
    filters: "Filtry",
    scope: "Vidíte projekty: {seen} z {all}.",
    more: "A další: {count}",
    nothing: "V tomto období nic není.",
  },
  sk: {
    as_of: "Stav k {date}",
    filters: "Filtre",
    scope: "Vidíte projekty: {seen} z {all}.",
    more: "A ďalšie: {count}",
    nothing: "V tomto období nič nie je.",
  },
  de: {
    as_of: "Stand: {date}",
    filters: "Filter",
    scope: "Sie sehen {seen} von {all} Projekten.",
    more: "Und {count} weitere",
    nothing: "Nichts in diesem Zeitraum.",
  },
  ua: {
    as_of: "Станом на {date}",
    filters: "Фільтри",
    scope: "Ви бачите проєкти: {seen} з {all}.",
    more: "І ще {count}",
    nothing: "За цей період нічого немає.",
  },
  pl: {
    as_of: "Stan na {date}",
    filters: "Filtry",
    scope: "Widzisz projekty: {seen} z {all}.",
    more: "I jeszcze {count}",
    nothing: "Nic w tym okresie.",
  },
  ko: {
    as_of: "{date} 기준",
    filters: "필터",
    scope: "프로젝트 {all}개 중 {seen}개를 볼 수 있습니다.",
    more: "외 {count}개",
    nothing: "이 기간에는 아무것도 없습니다.",
  },
  "pt-BR": {
    as_of: "Em {date}",
    filters: "Filtros",
    scope: "Você vê {seen} de {all} projetos.",
    more: "E mais {count}",
    nothing: "Nada neste período.",
  },
  id: {
    as_of: "Per {date}",
    filters: "Filter",
    scope: "Anda melihat {seen} dari {all} proyek.",
    more: "Dan {count} lainnya",
    nothing: "Tidak ada apa pun dalam periode ini.",
  },
  ro: {
    as_of: "La data de {date}",
    filters: "Filtre",
    scope: "Vedeți {seen} din {all} proiecte.",
    more: "Și încă {count}",
    nothing: "Nimic în această perioadă.",
  },
  "vi-VN": {
    as_of: "Tính đến {date}",
    filters: "Bộ lọc",
    scope: "Bạn thấy {seen} trong số {all} dự án.",
    more: "Và {count} mục nữa",
    nothing: "Không có gì trong kỳ này.",
  },
  "tr-TR": {
    as_of: "{date} itibarıyla",
    filters: "Filtreler",
    scope: "{all} projeden {seen} tanesini görüyorsunuz.",
    more: "Ve {count} tane daha",
    nothing: "Bu dönemde hiçbir şey yok.",
  },
  "ka-ge": {
    as_of: "მდგომარეობა: {date}",
    filters: "ფილტრები",
    scope: "ხედავთ პროექტებს: {seen} / {all}.",
    more: "და კიდევ {count}",
    nothing: "ამ პერიოდში არაფერია.",
  },
  nl: {
    as_of: "Stand op {date}",
    filters: "Filters",
    scope: "Je ziet {seen} van de {all} projecten.",
    more: "En nog {count}",
    nothing: "Niets in deze periode.",
  },
  bg: {
    as_of: "Към {date}",
    filters: "Филтри",
    scope: "Виждате {seen} от {all} проекта.",
    more: "И още {count}",
    nothing: "Няма нищо за този период.",
  },
};
