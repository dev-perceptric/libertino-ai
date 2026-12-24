/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TClientReport } from "@plane/types";
// components
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
// hooks
import { clientReportsService } from "@/hooks/use-client-reports";
// services
import type { TClientReportProblem } from "@/services/client-reports.service";

type Props = {
  workspaceSlug: string;
  report: TClientReport;
  onClose: () => void;
  onPublished: (report: TClientReport) => void;
  /** It isn't what they read anymore, or someone was first. */
  onChanged: (problem: TClientReportProblem) => void;
};

type TPdfCheck = { is: "checking" } | { is: "fine" } | { is: "wrong"; error?: string };

const CHECKING: TPdfCheck = { is: "checking" };

/** Draws the PDFs once to see whether they work, because after publishing it's too late to change a word. */
const usePdfCheck = (workspaceSlug: string, reportId: string) => {
  // states
  const [check, setCheck] = useState<TPdfCheck>(CHECKING);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isOpen = true;
    const draw = async () => {
      try {
        await clientReportsService.pdf(workspaceSlug, reportId, "full");
        if (isOpen) setCheck({ is: "fine" });
      } catch (error) {
        if (isOpen) setCheck({ is: "wrong", error: ((error ?? {}) as TClientReportProblem).error });
      }
    };
    void draw();
    return () => {
      isOpen = false;
    };
  }, [workspaceSlug, reportId, attempt]);

  const again = () => {
    setCheck(CHECKING);
    setAttempt((count) => count + 1);
  };
  return { check, again };
};

function PublishForm({ workspaceSlug, report, onClose, onPublished, onChanged }: Props) {
  // states
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { check, again } = usePdfCheck(workspaceSlug, report.id);
  // derived values
  const { client_name: client, readers, version } = report;
  const hasNoPdf = check.is === "wrong";

  const handleSubmit = async () => {
    setIsSaving(true);
    setError(undefined);
    try {
      onPublished(
        await clientReportsService.publish(workspaceSlug, report.id, { edit: report.edit, seen: report.seen })
      );
    } catch (reason) {
      const problem = (reason ?? {}) as TClientReportProblem;
      setIsSaving(false);
      if (problem.code) onChanged(problem);
      else setError(problem.error ?? `${t("client_reports.publish.failed")}. ${t("client_portal.common.try_again")}`);
    }
  };

  return (
    <DialogForm
      title={t("client_reports.publish.title")}
      description={t("client_reports.publish.about", { client })}
      submitLabel={t(hasNoPdf ? "client_reports.publish.without_pdf" : "client_reports.publish.action")}
      isSaving={isSaving || check.is === "checking"}
      error={error}
      notice={
        hasNoPdf && (
          <div role="status" className="flex flex-col items-start gap-2 rounded-md bg-layer-1 p-3">
            <p className="text-body-xs-regular text-primary">
              {check.error ?? t("client_reports.publish.no_pdf", { client })}
            </p>
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("client_reports.publish.try_pdf")}
              onClick={again}
            />
          </div>
        )
      }
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      {readers.length ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-body-xs-medium text-secondary">{t("client_reports.publish.gets_email")}</h3>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {readers.map(({ name, sees_amounts: seesAmounts }, index) => (
              // Two people can have the same name, and nothing moves while this is open
              // eslint-disable-next-line react/no-array-index-key
              <li key={`${index}-${name}`} className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-2">
                <span className="min-w-0 text-body-sm-regular break-words text-primary">{name}</span>
                <span className="text-caption-md-regular text-tertiary">
                  {t(`client_reports.publish.${seesAmounts ? "sees_amounts" : "no_amounts"}`)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-body-sm-regular text-secondary">{t("client_reports.publish.nobody", { client })}</p>
      )}
      <p className="text-body-sm-regular text-secondary">
        {[
          version > 1 && t("client_reports.publish.replaces", { version: version - 1 }),
          t("client_reports.publish.final"),
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
    </DialogForm>
  );
}

/** Who gets it, and that it's final. */
export function PublishDialog({ isOpen, ...form }: Props & { isOpen: boolean }) {
  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <PublishForm {...form} />
    </FormDialog>
  );
}
