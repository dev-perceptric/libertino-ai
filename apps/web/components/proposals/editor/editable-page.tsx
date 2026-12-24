/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { DateSelect } from "@plane/blocks/property-select";
import { CalendarOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type {
  TProposalLine,
  TProposalPage,
  TProposalPagePart,
  TProposalPart,
  TProposalPartId,
  TProposalPrice,
} from "@plane/types";
import { cn } from "@plane/utils";
// components
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useInvoiceAccess } from "@/hooks/use-invoices";
// local imports
import { PriceTable } from "../page/price-table";
import { DateLines, IncludedList, ProposalFrame } from "../page/proposal-page";
import { EditableHtml } from "./editable-html";
import type { TEdge } from "./editable-part";
import { EditablePart } from "./editable-part";
import type { TProposalDraft } from "./use-proposal-draft";

const MAX_TITLE = 200;
const TITLE_ID = "proposal-title";
export const findTitle = (): HTMLElement | null => document.getElementById(TITLE_ID);

type TPartOf<TId extends TProposalPartId> = Extract<TProposalPagePart, { id: TId }>;

/** What this part shows next to its text. Nothing while there's nothing in it. */
const findPart = <TId extends TProposalPartId>(page: TProposalPage, id: TId): TPartOf<TId> | undefined =>
  page.parts.find((part): part is TPartOf<TId> => part.id === id);

const PLACEHOLDERS: Readonly<Partial<Record<TProposalPartId, string>>> = {
  intro: "proposals.editor.placeholder_intro",
  included: "proposals.editor.placeholder_included",
  terms: "proposals.editor.placeholder_terms",
};

const isFixed = ({ basis }: TProposalLine): boolean => basis === "fixed";

type TDatesProps = {
  draft: TProposalDraft;
  /** The last day of a retainer follows from its months. */
  isRetainer: boolean;
};

const DatesFields = observer(function DatesFields({ draft, isRetainer }: TDatesProps) {
  const { proposal, state, change } = draft;
  // store hooks
  const { data: profile } = useUserProfile();
  // hooks
  const { t } = useTranslation();
  // derived values
  const part = findPart(proposal.page, "dates");
  const fields = (["starts_on", "ends_on"] as const).filter((field) => field === "starts_on" || !isRetainer);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-4">
        {fields.map((field) => {
          const day = proposal[field];
          const error = state.status === "failed" && state.field === field ? state.message : undefined;
          return (
            <fieldset key={field} className="flex w-full max-w-60 min-w-0 flex-col items-start">
              <legend className="mb-1.5 text-body-sm-medium text-primary">{t(`proposals.editor.${field}`)}</legend>
              <DateSelect
                variant="select-md"
                className="w-full max-w-none"
                value={day ? parseDay(day) : null}
                onChange={(picked) => change({ [field]: picked ? toPayloadDate(picked) : null })}
                minDate={field === "ends_on" && proposal.starts_on ? parseDay(proposal.starts_on) : undefined}
                placeholder={t("proposals.editor.pick_day")}
                weekStartsOn={profile?.start_of_the_week}
                icon={<CalendarOutline className="size-4" />}
                clearable
              />
              {error && (
                <p role="alert" className="mt-1.5 text-caption-md-regular text-danger-primary">
                  {error}
                </p>
              )}
            </fieldset>
          );
        })}
      </div>
      {isRetainer && part?.months && <DateLines part={{ ...part, starts_on: null }} />}
      <p className="text-caption-md-regular text-tertiary">
        {part ? isRetainer && t("proposals.editor.ends_by_itself") : t("proposals.editor.no_dates")}
      </p>
    </div>
  );
});

type Props = {
  workspaceSlug: string;
  draft: TProposalDraft;
  clientId: string | undefined;
  isRetainer: boolean;
  onOpenServices: () => void;
};

/** The page of the client, where every text can be changed in its place. */
export const EditablePage = observer(function EditablePage(props: Props) {
  const { workspaceSlug, draft, clientId, isRetainer, onOpenServices } = props;
  const { proposal, epoch, change } = draft;
  const { parts, page } = proposal;
  // states
  const [announcement, setAnnouncement] = useState("");
  // hooks
  const { t } = useTranslation();
  const { canView: canPlan } = useInvoiceAccess(workspaceSlug);
  // derived values
  const price = findPart(page, "price")?.price;
  const included = findPart(page, "included");
  const isEmpty = !price?.sections?.length && !price?.open_hours.length && !price?.total;

  // Only a fixed price can be paid in parts. Without the lines nothing here tells if there is one
  const hasFixed = price?.shows !== "lines" || price.sections?.some(({ lines }) => lines?.some(isFixed));

  const getName = ({ id, title }: TProposalPart): string => title || t(`proposals.parts.${id}`);

  const changePart = (id: TProposalPartId, data: Partial<TProposalPart>): void =>
    change((current) => ({ parts: current.parts.map((part) => (part.id === id ? { ...part, ...data } : part)) }));

  /** Puts a part above or below another one. */
  const move = (moved: TProposalPart, targetId: TProposalPartId, edge: TEdge): void => {
    const rest = parts.filter(({ id }) => id !== moved.id);
    const place = rest.findIndex(({ id }) => id === targetId) + (edge === "top" ? 0 : 1);
    change((current) => {
      const others = current.parts.filter(({ id }) => id !== moved.id);
      const own = current.parts.filter(({ id }) => id === moved.id);
      return { parts: [...others.slice(0, place), ...own, ...others.slice(place)] };
    });
    setAnnouncement(t("proposals.editor.moved", { part: getName(moved), place: place + 1, count: parts.length }));
  };

  const renderServices = () => (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-subtle-1 px-4 py-4">
      <p className="text-body-sm-regular text-secondary">{t("proposals.editor.no_lines")}</p>
      <Button
        variant="secondary"
        size="md"
        stretch="auto"
        label={t("proposals.editor.open_services")}
        onClick={onOpenServices}
      />
    </div>
  );

  const renderPrice = (shown: TProposalPrice) => (
    <>
      <PriceTable price={shown} />
      {canPlan && !isRetainer && hasFixed && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t(shown.plan?.length ? "planned_invoices.plan.change" : "planned_invoices.plan.action")}
          onClick={onOpenServices}
        />
      )}
    </>
  );

  const renderBody = (id: TProposalPartId) => {
    if (id === "included") return included && <IncludedList sections={included.sections} />;
    if (id === "price") return price && !isEmpty ? renderPrice(price) : renderServices();
    return id === "dates" && <DatesFields draft={draft} isRetainer={isRetainer} />;
  };

  return (
    <ProposalFrame
      page={page}
      title={
        <h1 className="-mx-2 flex">
          <textarea
            id={TITLE_ID}
            rows={1}
            aria-label={t("proposals.editor.title_label")}
            placeholder={t("proposals.editor.title_placeholder")}
            maxLength={MAX_TITLE}
            value={proposal.title}
            // A title is one line, however long
            onChange={(e) => change({ title: e.target.value.replaceAll("\n", " ") })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
            }}
            className="field-sizing-content w-full resize-none rounded-md bg-transparent px-2 py-1 text-h3-semibold wrap-anywhere text-primary outline-none placeholder:text-placeholder hover:bg-layer-transparent-hover focus:bg-transparent focus:outline-2 focus:outline-accent-strong focus:outline-solid"
          />
        </h1>
      }
    >
      <span aria-live="polite" className="sr-only">
        {announcement}
      </span>
      {parts.map((part, index) => {
        const placeholder = PLACEHOLDERS[part.id];
        // Prices and dates speak for themselves. A text that's there already can still be changed
        const hasText = placeholder || part.html;
        return (
          <EditablePart
            key={part.id}
            part={part}
            place={index + 1}
            count={parts.length}
            onHeading={(title) => changePart(part.id, { title })}
            onMove={(by) => move(part, parts[index + by].id, by < 0 ? "top" : "bottom")}
            onDrop={(id, edge) => {
              const moved = parts.find((other) => other.id === id);
              if (moved) move(moved, part.id, edge);
            }}
            onHide={(isHidden) => {
              changePart(part.id, { is_hidden: isHidden });
              setAnnouncement(
                t(isHidden ? "proposals.editor.hidden_part" : "proposals.editor.shown_part", { part: getName(part) })
              );
            }}
          >
            {hasText && (
              <EditableHtml
                key={epoch}
                workspaceSlug={workspaceSlug}
                proposalId={proposal.id}
                clientId={clientId}
                partId={part.id}
                html={part.html}
                label={getName(part)}
                placeholder={placeholder ? t(placeholder) : ""}
                onChange={(html) => changePart(part.id, { html })}
              />
            )}
            <div className={cn("flex flex-col gap-4 empty:hidden")}>{renderBody(part.id)}</div>
          </EditablePart>
        );
      })}
    </ProposalFrame>
  );
});
