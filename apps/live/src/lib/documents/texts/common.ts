/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TDocumentLanguage } from "../format";

/** Words every document has. */
export const COMMON_TEXTS: Record<TDocumentLanguage, { page: string }> = {
  en: { page: "Page {page} of {total}" },
  fr: { page: "Page {page} sur {total}" },
  es: { page: "Página {page} de {total}" },
  ja: { page: "{page} / {total} ページ" },
  "zh-CN": { page: "第 {page} 页，共 {total} 页" },
  "zh-TW": { page: "第 {page} 頁，共 {total} 頁" },
  ru: { page: "Страница {page} из {total}" },
  it: { page: "Pagina {page} di {total}" },
  cs: { page: "Strana {page} z {total}" },
  sk: { page: "Strana {page} z {total}" },
  de: { page: "Seite {page} von {total}" },
  ua: { page: "Сторінка {page} з {total}" },
  pl: { page: "Strona {page} z {total}" },
  ko: { page: "{page} / {total}페이지" },
  "pt-BR": { page: "Página {page} de {total}" },
  id: { page: "Halaman {page} dari {total}" },
  ro: { page: "Pagina {page} din {total}" },
  "vi-VN": { page: "Trang {page} / {total}" },
  "tr-TR": { page: "Sayfa {page} / {total}" },
  "ka-ge": { page: "გვერდი {page} / {total}" },
  nl: { page: "Pagina {page} van {total}" },
  bg: { page: "Страница {page} от {total}" },
};
