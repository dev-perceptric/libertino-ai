/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { CSSProperties, ReactNode } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TProposalPage, TProposalPagePart } from "@plane/types";
import { cn, getFileURL } from "@plane/utils";
// components
import { useDay } from "@/components/budgets/helper";
// local imports
import { useMonths } from "../helper";
import { PriceTable } from "./price-table";
import { ProposalText } from "./proposal-text";

// The logo of a sent proposal is kept inside it
const INLINE_PICTURE = "data:";

// Fonts that are on most computers, so the page asks no other server for one
const FONTS: Readonly<Record<string, string>> = {
  source_serif: '"Source Serif 4", "Source Serif Pro", Georgia, "Times New Roman", serif',
};

type TIncluded = Extract<TProposalPagePart, { id: "included" }>;
type TDates = Extract<TProposalPagePart, { id: "dates" }>;

/** The services, by section. */
export function IncludedList({ sections }: Pick<TIncluded, "sections">) {
  return sections.map(({ name, text, lines }, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- sections have no id here, and stay in their order
    <div key={index} className="flex flex-col gap-2">
      {name && <h3 className="text-body-md-semibold break-words text-primary">{name}</h3>}
      {text && <p className="text-body-sm-regular break-words whitespace-pre-line text-secondary">{text}</p>}
      <ul className="flex flex-col gap-2">
        {lines.map((line, lineIndex) => (
          // oxlint-disable-next-line react/no-array-index-key -- the same goes for lines
          <li key={lineIndex} className="flex flex-col text-body-sm-regular">
            <span className={cn("break-words text-primary", !name && "text-body-sm-medium")}>{line.name}</span>
            {line.text && <span className="break-words whitespace-pre-line text-secondary">{line.text}</span>}
          </li>
        ))}
      </ul>
    </div>
  ));
}

export function DateLines({ part }: { part: Pick<TDates, "starts_on" | "ends_on" | "months"> }) {
  const { starts_on: startsOn, ends_on: endsOn, months } = part;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMonths = useMonths();
  const lines = [
    startsOn && t("proposals.page.starts_on", { date: formatDay(startsOn) }),
    endsOn && t("proposals.page.ends_on", { date: formatDay(endsOn) }),
    months && t("proposals.page.runs", { months: formatMonths(months) }),
  ].filter(Boolean);
  return <p className="text-body-sm-regular whitespace-pre-line text-primary">{lines.join("\n")}</p>;
}

function Part({ proposalId, part }: { proposalId: string; part: TProposalPagePart }) {
  // hooks
  const { t } = useTranslation();
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-h5-semibold break-words text-primary">{part.title || t(`proposals.parts.${part.id}`)}</h2>
      {part.html && <ProposalText id={`${proposalId}-${part.id}`} html={part.html} />}
      {part.id === "included" && <IncludedList sections={part.sections} />}
      {part.id === "price" && <PriceTable price={part.price} />}
      {part.id === "dates" && <DateLines part={part} />}
    </section>
  );
}

type TFrameProps = {
  page: TProposalPage;
  /** In place of the title, for someone who's writing it */
  title?: ReactNode;
  children: ReactNode;
};

/** The sheet of paper: whose it is, for whom, and what's in it. */
export function ProposalFrame({ page, title, children }: TFrameProps) {
  const { style, valid_until: validUntil, number, version } = page;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  // derived values
  const facts = [
    page.client_name && t("proposals.page.for_client", { name: page.client_name }),
    page.sent_by && t("proposals.page.by", { name: page.sent_by }),
    validUntil && t("proposals.page.valid_until", { date: formatDay(validUntil) }),
  ].filter(Boolean);

  return (
    <article
      aria-label={page.title || t("proposals.proposal")}
      className="@container w-full rounded-lg border border-subtle bg-surface-1"
      style={
        {
          "--proposal-accent": style.accent_color || "var(--border-color-accent-strong)",
          fontFamily: FONTS[style.font],
        } as CSSProperties
      }
    >
      <div className="flex flex-col gap-8 px-4 py-6 @xl:px-10 @xl:py-10">
        <header className="flex flex-col gap-5">
          {style.logo ? (
            <img
              src={style.logo.startsWith(INLINE_PICTURE) ? style.logo : getFileURL(style.logo)}
              alt={style.name}
              className="max-h-12 max-w-40 self-start object-contain"
            />
          ) : (
            <span className="text-body-sm-semibold break-words text-primary">{style.name}</span>
          )}
          <div className="flex flex-col gap-1">
            {title ?? <h1 className="text-h3-semibold break-words text-primary">{page.title}</h1>}
            <p className="text-body-sm-regular break-words text-secondary">{facts.join(" · ")}</p>
            {number && (
              <p className="text-body-xs-regular text-tertiary">{t("proposals.page.version", { number, version })}</p>
            )}
          </div>
        </header>
        {children}
        {style.footer && (
          <footer className="border-t border-subtle pt-3 text-caption-md-regular break-words whitespace-pre-wrap text-tertiary">
            {style.footer}
          </footer>
        )}
      </div>
    </article>
  );
}

/** A proposal as the client reads it: by link, in the portal, and for the team in the preview. */
export function ProposalPage({ page, actions }: { page: TProposalPage; actions?: ReactNode }) {
  return (
    <>
      <ProposalFrame page={page}>
        {page.parts.map((part) => (
          <Part key={part.id} proposalId={page.id} part={part} />
        ))}
      </ProposalFrame>
      {actions}
    </>
  );
}
