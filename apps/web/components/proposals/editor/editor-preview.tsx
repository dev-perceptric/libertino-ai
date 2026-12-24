/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { InLanguage, useTranslation } from "@plane/i18n";
import type { TProposalPage } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { getIntlLocale } from "@/components/time-tracking/helper";
// hooks
import { keepFocus } from "@/hooks/keep-focus";
// local imports
import { ProposalPage } from "../page/proposal-page";

const SIZES = ["phone", "computer"] as const;
type TSize = (typeof SIZES)[number];

const WIDTHS: Readonly<Record<TSize, string>> = { phone: "max-w-[360px]", computer: "max-w-3xl" };

/** The page in the language of the client, whatever the team member reads. */
export function PageAsClient({ page }: { page: TProposalPage }) {
  return (
    <div lang={getIntlLocale(page.language)}>
      <InLanguage language={page.language} fallback={<PortalListLoader />}>
        <ProposalPage page={page} />
      </InLanguage>
    </div>
  );
}

/** How the client sees it, on a phone or on a computer. */
export function EditorPreview({ page, onClose }: { page: TProposalPage; onClose: () => void }) {
  // states
  const [size, setSize] = useState<TSize>("computer");
  // refs
  const sectionRef = useRef<HTMLElement>(null);
  // hooks
  const { t } = useTranslation();

  // The button that opened it is gone
  useEffect(() => keepFocus(() => sectionRef.current), []);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label={t("proposals.editor.preview")}
      className="flex flex-col items-center gap-4 outline-none"
    >
      <div className="flex w-full max-w-3xl flex-wrap items-center justify-between gap-3">
        {/* On a phone there's nothing to pick: that is how it looks */}
        <div className="max-sm:hidden">
          <Tabs variant="contained" stretch="auto" value={size} onValueChange={(value) => setSize(value as TSize)}>
            <TabsList aria-label={t("proposals.editor.preview_as")}>
              {SIZES.map((value) => (
                <Tab key={value} value={value} label={t(`proposals.editor.${value}`)} />
              ))}
            </TabsList>
          </Tabs>
        </div>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("proposals.editor.back_to_writing")}
          onClick={onClose}
        />
      </div>
      <div className={cn("w-full", WIDTHS[size])}>
        <PageAsClient page={page} />
      </div>
    </section>
  );
}
