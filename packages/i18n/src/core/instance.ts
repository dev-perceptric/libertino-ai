/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import ICU from "i18next-icu";
import resourcesToBackend from "i18next-resources-to-backend";
import { FALLBACK_LANGUAGE, I18NEXT_LANGUAGES, LANGUAGE_STORAGE_KEY, getLanguage } from "../constants/language";

import type { i18n as I18nInstance } from "i18next";

export const i18nInstance: I18nInstance = createInstance();

/** All texts of a language are in one file and one namespace. Searching many namespaces for every text is slow. */
const NAMESPACE = "all";

i18nInstance
  .use(ICU)
  .use(initReactI18next)
  // The build puts the texts of src/locales together in dist/languages, next to this code.
  .use(resourcesToBackend((language: string) => import(`./languages/${getLanguage(language)}.json`)));

const initialLng =
  typeof window !== "undefined" ? localStorage.getItem(LANGUAGE_STORAGE_KEY) || FALLBACK_LANGUAGE : FALLBACK_LANGUAGE;

export const initPromise = i18nInstance.init({
  lng: initialLng,
  fallbackLng: FALLBACK_LANGUAGE,
  supportedLngs: I18NEXT_LANGUAGES,
  ns: NAMESPACE,
  defaultNS: NAMESPACE,
  partialBundledLanguages: true,
  keySeparator: ".",
  nsSeparator: false,
  interpolation: { escapeValue: false },
  returnNull: false,
  returnEmptyString: false,
  // Pinned explicitly even though it's the default — i18next-icu intercepts the
  // format pipeline and returns raw objects regardless of this flag, so the runtime
  // guard in useTranslation is what actually prevents React crashes. Documenting
  // intent here so this isn't accidentally flipped.
  returnObjects: false,
  react: { useSuspense: false },
});
