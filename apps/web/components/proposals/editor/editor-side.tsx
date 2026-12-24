/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { Ref } from "react";
import Link from "next/link";
// plane imports
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { SUPPORTED_LANGUAGES, useTranslation } from "@plane/i18n";
import type { TProposalMissing, TProposalMissingCode, TProposalPriceShows } from "@plane/types";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";
// local imports
import type { TProposalDraft } from "./use-proposal-draft";

const PRICE_SHOWS: readonly TProposalPriceShows[] = ["lines", "sections", "total"];

const LINK =
  "rounded-xs text-start text-body-sm-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong";

type TMissingProps = {
  missing: TProposalMissing[];
  /** Where each thing can be fixed. Without a place it's only text */
  links: Partial<Record<TProposalMissingCode, string>>;
  onTitle?: () => void;
  /** When someone goes to fix one */
  onLeave?: () => void;
};

/** What it still needs before it can go out, with the way to each of them. */
export function MissingList({ missing, links, onTitle, onLeave }: TMissingProps) {
  // hooks
  const { t, currentLocale } = useTranslation();
  const list = new Intl.ListFormat(getIntlLocale(currentLocale), { type: "conjunction" });

  return (
    <ul className="flex flex-col gap-2">
      {missing.map(({ code, names }) => {
        const text = t(`proposals.editor.missing.${code}`, { names: list.format(names) });
        const href = links[code];
        const renderText = () => {
          if (code === "title" && onTitle)
            return (
              <button type="button" className={LINK} onClick={onTitle}>
                {text}
              </button>
            );
          if (href)
            return (
              <Link href={href} className={LINK} onClick={onLeave}>
                {text}
              </Link>
            );
          return <span className="text-body-sm-regular text-primary">{text}</span>;
        };
        return (
          <li key={code} className="break-words">
            {renderText()}
          </li>
        );
      })}
    </ul>
  );
}

type Props = Omit<TMissingProps, "onLeave"> & {
  draft: TProposalDraft;
  /** Gets the focus when someone wants to send it too early */
  missingRef?: Ref<HTMLHeadingElement>;
};

/** How the page looks, and what's missing. */
export function EditorSide({ draft, missing, links, onTitle, missingRef }: Props) {
  const { proposal, change } = draft;
  // hooks
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2
          ref={missingRef}
          tabIndex={-1}
          // Pressing Send brings you here, so the ring shows after a click too
          className="w-fit rounded-xs text-body-sm-medium text-primary outline-none focus:ring-2 focus:ring-accent-strong"
        >
          {missing.length
            ? t("proposals.editor.missing_count", { count: missing.length })
            : t("proposals.editor.missing_title")}
        </h2>
        {missing.length ? (
          <MissingList missing={missing} links={links} onTitle={onTitle} />
        ) : (
          <p className="text-body-sm-regular text-tertiary">{t("proposals.editor.missing_none")}</p>
        )}
      </section>
      <RadioGroupField<TProposalPriceShows>
        name="price_shows"
        size="lg"
        density="comfortable"
        label={t("proposals.editor.price_shows")}
        value={proposal.price_shows}
        onValueChange={(price_shows) => change({ price_shows })}
      >
        {PRICE_SHOWS.map((value) => (
          <RadioGroupFieldOption key={value} value={value} label={t(`proposals.editor.price_shows_${value}`)} />
        ))}
      </RadioGroupField>
      {/* Only lines have hours, and only lines and sections have work that isn't billed */}
      {proposal.price_shows === "lines" && (
        <SwitchField
          size="lg"
          switchSize="sm"
          label={t("proposals.editor.shows_hours")}
          description={t("proposals.editor.shows_hours_hint")}
          checked={proposal.shows_hours}
          onCheckedChange={(shows_hours) => change({ shows_hours })}
        />
      )}
      <SwitchField
        size="lg"
        switchSize="sm"
        label={t("proposals.editor.shows_not_billed")}
        checked={proposal.shows_not_billed}
        onCheckedChange={(shows_not_billed) => change({ shows_not_billed })}
      />
      {/* The default width is wider than the drawer on a phone */}
      <SelectField
        size="lg"
        width="fit"
        label={t("proposals.editor.language")}
        description={t("proposals.editor.language_hint")}
        options={SUPPORTED_LANGUAGES.map(({ value, label }) => ({ value, label }))}
        value={SUPPORTED_LANGUAGES.find(({ value }) => value === proposal.language)?.value ?? null}
        onValueChange={(language) => language && change({ language })}
      />
    </div>
  );
}
