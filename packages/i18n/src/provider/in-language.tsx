/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { i18n as I18nInstance } from "i18next";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { I18nextProvider } from "react-i18next";
import { i18nInstance, initPromise } from "../core";

type Props = {
  /** One of ours, such as "nl" */
  language: string;
  /** Shows while the texts of that language load */
  fallback: ReactNode;
  children: ReactNode;
};

/** Shows its children in one language, for a page that was written in it. The language of the app stays as it is. */
export function InLanguage({ language, fallback, children }: Props) {
  // states
  const [shown, setShown] = useState<{ language: string; instance: I18nInstance } | undefined>();

  useEffect(() => {
    let isGone = false;
    const load = async () => {
      await initPromise;
      // It shares the texts that are loaded already, and picks from them in its own language
      const instance = i18nInstance.cloneInstance({ lng: language });
      await instance.changeLanguage(language);
      if (!isGone) setShown({ language, instance });
    };
    load().catch(() => {
      // Better in the language of the app than not at all
      if (!isGone) setShown({ language, instance: i18nInstance });
    });
    return () => {
      isGone = true;
    };
  }, [language]);

  if (shown?.language !== language) return fallback;
  return <I18nextProvider i18n={shown.instance}>{children}</I18nextProvider>;
}
