/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerHeaderContent,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TClientReport, TClientReportChange, TClientReportContent, TClientReportCopy } from "@plane/types";
// components
import { today, useDuration } from "@/components/time-tracking/helper";
import { WorkspaceLogo } from "@/components/workspace/logo";
// hooks
import { useElementWidth } from "@/hooks/use-element-width";
// local imports
import { getCopy, getHideKey } from "./helper";
import { ReportBody } from "./report-body";
import { ReportParts } from "./report-parts";
import type { TReportText } from "./use-report-text";
import { CONFLICT_ID } from "./use-report-text";

// The page needs this much next to the parts
const SIDE_MIN_WIDTH = 900;
const MAX_TEXT = 5000;

const COPIES: readonly TClientReportCopy[] = ["full", "plain"];

/** Which of the two groups of readers someone looks along with. */
export function CopyField(props: { copy: TClientReportCopy; onChange: (copy: TClientReportCopy) => void }) {
  const { copy, onChange } = props;
  // hooks
  const { t } = useTranslation();
  return (
    <SelectField
      size="md"
      width="fit"
      label={t("client_reports.editor.see_as")}
      options={COPIES.map((value) => ({ value, label: t(`client_reports.editor.${value}`) }))}
      value={copy}
      onValueChange={(value) => value && onChange(value as TClientReportCopy)}
    />
  );
}

/** The words on top, as a field in the place where the client reads them. */
function TextField({ client, text }: { client: string; text: TReportText }) {
  // hooks
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <TextAreaField
        size="lg"
        autoResize
        rows={3}
        maxLength={MAX_TEXT}
        label={t("client_reports.editor.text", { client })}
        description={t("client_reports.editor.text_about", { client })}
        placeholder={t("client_reports.editor.text_placeholder")}
        value={text.text}
        onChange={(event) => text.change(event.target.value)}
        onBlur={() => void text.leave()}
      />
      {text.theirs !== undefined && (
        <div
          id={CONFLICT_ID}
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-subtle bg-layer-1 p-4"
        >
          <p className="text-body-sm-medium text-primary">{t("client_reports.editor.text_changed")}</p>
          <p className="text-body-sm-regular wrap-anywhere whitespace-pre-wrap text-secondary">
            {text.theirs || t("client_reports.editor.text_emptied")}
          </p>
          <span className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="sm"
              stretch="auto"
              label={t("client_reports.editor.keep_mine")}
              onClick={text.keepMine}
            />
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("client_reports.editor.take_theirs")}
              onClick={text.takeTheirs}
            />
          </span>
        </div>
      )}
    </div>
  );
}

/** The draft with what was just hidden or shown, before the server answered. */
const withChoices = (
  { content }: TClientReport,
  hidden: ReadonlySet<string>,
  parts: TClientReport["parts"]
): TClientReportContent => {
  const isOff = new Set(parts.flatMap((part) => (part.is_hidden ? [part.key] : [])));
  return {
    ...content,
    parts: content.parts.map((part) => {
      const mark = <T extends { id: string }>(row: T) => ({ ...row, is_hidden: hidden.has(getHideKey(part, row.id)) });
      if (part.key === "hours") return { ...part, is_hidden: isOff.has(part.key), budgets: part.budgets.map(mark) };
      if (part.key === "invoices") return { ...part, is_hidden: isOff.has(part.key), items: part.items.map(mark) };
      return { ...part, is_hidden: isOff.has(part.key), items: part.items.map(mark) };
    }),
  };
};

type Props = {
  report: TClientReport;
  /** What was changed a moment ago and isn't saved yet */
  wanted: TClientReportChange | undefined;
  text: TReportText;
  copy: TClientReportCopy;
  logo: string | null | undefined;
  onCopy: (copy: TClientReportCopy) => void;
  onChange: (change: TClientReportChange) => void;
};

/** A draft: the page as the client gets it, with what's in it on the side. */
export function ReportEditor(props: Props) {
  const { report, wanted, text, copy, logo, onCopy, onChange } = props;
  const { client_name: client, content, waiting_minutes: waiting, is_whole_client: isWhole } = report;
  // states
  const [isSideOpen, setIsSideOpen] = useState(false);
  // hooks
  const { ref, width } = useElementWidth();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const isWide = width === undefined || width >= SIDE_MIN_WIDTH;
  const parts = wanted?.parts ?? report.parts;
  const hidden = new Set(wanted?.hidden ?? report.hidden);

  const toggle = (key: string) =>
    onChange({ hidden: hidden.has(key) ? [...hidden].filter((known) => known !== key) : [...hidden, key] });

  const side = (
    <ReportParts report={report} parts={parts} hidden={hidden} onChange={(next) => onChange({ parts: next })} />
  );
  const notes = [
    waiting > 0 && t("client_reports.editor.waiting", { hours: formatDuration(waiting), client }),
    !isWhole && t("client_reports.editor.own_budgets", { client }),
  ].filter(Boolean);

  return (
    <div ref={ref} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <CopyField copy={copy} onChange={onCopy} />
        {!isWide && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("client_reports.editor.parts")}
            onClick={() => setIsSideOpen(true)}
          />
        )}
      </div>
      {notes.length > 0 && (
        <div role="note" className="flex flex-col gap-1 rounded-lg bg-layer-1 px-4 py-3">
          {notes.map((note) => (
            <p key={String(note)} className="text-body-sm-regular text-primary">
              {note}
            </p>
          ))}
        </div>
      )}
      <div className="flex items-start gap-8">
        <div
          role="region"
          aria-label={t("client_reports.editor.page", { client })}
          className="min-w-0 flex-1 rounded-lg border border-subtle bg-surface-1 px-4 py-6 sm:px-10 sm:py-10"
        >
          <ReportBody
            content={getCopy(withChoices(report, hidden, parts), copy)}
            logo={<WorkspaceLogo logo={logo} name={content.agency} />}
            asOf={today()}
            textField={<TextField client={client} text={text} />}
            empty={content.parts.length ? t("client_reports.body.nothing") : t("client_reports.editor.nothing")}
            onToggle={toggle}
          />
        </div>
        {isWide && <aside className="sticky top-6 w-64 shrink-0">{side}</aside>}
      </div>
      <Drawer
        open={isSideOpen && !isWide}
        swipeDirection="right"
        onOpenChange={(open) => !open && setIsSideOpen(false)}
      >
        <DrawerPanel variant="overlay" side="end" size="sm" backdrop>
          <DrawerHeader>
            <DrawerHeaderContent>
              <DrawerTitle>{t("client_reports.title")}</DrawerTitle>
            </DrawerHeaderContent>
            <DrawerHeaderActions side="end">
              <DrawerClose
                render={
                  <IconButton variant="ghost" size="md" aria-label={t("close")} icon={<Icon icon={CloseOutline} />} />
                }
              />
            </DrawerHeaderActions>
          </DrawerHeader>
          <DrawerBody tabIndex={0}>{side}</DrawerBody>
        </DrawerPanel>
      </Drawer>
    </div>
  );
}
