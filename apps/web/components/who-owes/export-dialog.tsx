/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceExport } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { DialogForm } from "@/components/invoices/form-dialog";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useInvoiceExport, whoOwesService } from "@/hooks/use-who-owes";
// local imports
import { OwnDays, PeriodSelect } from "./period-filter";
import type { TDays, TPeriod } from "./periods";
import { getDays } from "./periods";

const PERIODS = ["last_month", "last_quarter", "this_year", "last_year", "own"] as const satisfies TPeriod[];

/** Remembers the last file in this browser, so someone can leave and come back for it. */
const getStoreKey = (workspaceSlug: string) => `INVOICE_EXPORT_${workspaceSlug}`;

type TProps = { workspaceSlug: string; onClose: () => void };

function ExportForm({ workspaceSlug, onClose, onMade }: TProps & { onMade: (id: string) => void }) {
  // states
  const [period, setPeriod] = useState<TPeriod>("last_month");
  const [ownDays, setOwnDays] = useState<Partial<TDays>>({});
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  // derived values
  const days = getDays(period, today()) ?? ownDays;

  const handleSubmit = async () => {
    const { from, to } = days;
    if (!from || !to) return setError(t("who_owes.export.dates_required"));
    setError(undefined);
    setIsSaving(true);
    try {
      const { id } = await whoOwesService.makeExport(workspaceSlug, { from, to });
      onMade(id);
    } catch (problem) {
      setError((problem as { error?: string } | undefined)?.error ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <DialogForm
      title={t("who_owes.export.title")}
      description={t("who_owes.export.description")}
      submitLabel={t("who_owes.export.make")}
      isSaving={isSaving}
      error={error}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <PeriodSelect
        isField
        periods={PERIODS}
        value={period}
        onChange={(value) => {
          setPeriod(value);
          setError(undefined);
        }}
      />
      {period === "own" ? (
        <OwnDays
          days={ownDays}
          onChange={(value) => {
            setOwnDays(value);
            setError(undefined);
          }}
        />
      ) : (
        days.from &&
        days.to && (
          <p className="text-body-xs-regular text-secondary">{`${formatDay(days.from)} – ${formatDay(days.to)}`}</p>
        )
      )}
    </DialogForm>
  );
}

type TFileProps = TProps & { file: TInvoiceExport | undefined; isGone: boolean; onAgain: () => void };

function ExportFile({ workspaceSlug, file, isGone, onClose, onAgain }: TFileProps) {
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  // derived values
  const isReady = file?.state === "ready" && file.has_file;
  // An old one is thrown away after a while
  const isLost = isGone || (file?.state === "ready" && !file.has_file);
  const isMaking = !isLost && (!file || file.state === "making");

  const getTitle = (): string => {
    if (isReady) return t("who_owes.export.ready");
    return isMaking ? t("who_owes.export.making") : t("who_owes.export.title");
  };

  const getText = (): string => {
    if (isLost) return t("who_owes.export.gone");
    if (isMaking) return t("who_owes.export.making_hint");
    if (!file || !isReady) return t("who_owes.export.failed");
    const { invoice_count, from, to } = file;
    const about = t("who_owes.export.ready_count", {
      count: invoice_count,
      from: formatDay(from),
      to: formatDay(to),
    });
    return `${about}. ${t("who_owes.export.kept")}`;
  };

  return (
    <DialogMain>
      <DialogHeader>
        <DialogHeading>
          <DialogTitle>{getTitle()}</DialogTitle>
          <DialogDescription>
            <span role="status">{getText()}</span>
          </DialogDescription>
        </DialogHeading>
      </DialogHeader>
      <DialogBody>
        {isMaking && (
          <span
            aria-hidden="true"
            className="block h-1.5 w-full animate-pulse rounded-full bg-accent-primary motion-reduce:animate-none"
          />
        )}
      </DialogBody>
      <DialogActions>
        <Button variant="secondary" size="lg" stretch="auto" label={t("close")} onClick={onClose} />
        {!isMaking && (
          <Button
            variant={isReady ? "secondary" : "primary"}
            size="lg"
            stretch="auto"
            label={t("who_owes.export.again")}
            onClick={onAgain}
          />
        )}
        {isReady && file && (
          <Button
            variant="primary"
            size="lg"
            stretch="auto"
            nativeButton={false}
            label={t("who_owes.export.download")}
            // oxlint-disable-next-line jsx_a11y/anchor-has-content -- the button puts its label in it
            render={<a href={whoOwesService.getFileUrl(workspaceSlug, file.id)} />}
          />
        )}
      </DialogActions>
    </DialogMain>
  );
}

function ExportContent({ workspaceSlug, onClose }: TProps) {
  // states
  const [exportId, setExportId] = useState(() => localStorage.getItem(getStoreKey(workspaceSlug)) ?? undefined);
  // hooks
  const { data: file, error } = useInvoiceExport(workspaceSlug, exportId);

  const remember = (id: string | undefined) => {
    if (id) localStorage.setItem(getStoreKey(workspaceSlug), id);
    else localStorage.removeItem(getStoreKey(workspaceSlug));
    setExportId(id);
  };

  if (!exportId) return <ExportForm workspaceSlug={workspaceSlug} onClose={onClose} onMade={remember} />;
  return (
    <ExportFile
      workspaceSlug={workspaceSlug}
      file={file}
      isGone={Boolean(error && !file)}
      onClose={onClose}
      onAgain={() => remember(undefined)}
    />
  );
}

/** Makes one file with the invoices, payments and PDFs of a period. Closing it doesn't stop the work. */
export function ExportDialog({ isOpen, ...props }: TProps & { isOpen: boolean }) {
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent size="sm">
        <ExportContent {...props} />
      </DialogContent>
    </Dialog>
  );
}
