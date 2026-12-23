/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TReportSourceKey } from "@plane/types";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useReportSources } from "@/hooks/use-reports";
// local imports
import { getReportUrl } from "./helper";

const SOURCES: TReportSourceKey[] = ["hours", "work_items", "projects", "clients"];

type Props = { workspaceSlug: string; isOpen: boolean; onClose: () => void };

function NewReportSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, isOpen, onClose, onRestart } = props;
  // states
  const [source, setSource] = useState<string | undefined>();
  const [start, setStart] = useState<string | undefined>();
  // hooks
  const router = useAppRouter();
  const { t } = useTranslation();
  const { data: catalog, isLoading } = useReportSources(workspaceSlug);
  // derived values
  const starts = catalog?.sources.find(({ key }) => key === source)?.starts ?? [];
  const picked = starts.find(({ key }) => key === start) ?? starts[0];

  const steps: TWizardStep[] = [
    {
      id: "source",
      title: t("reports.wizard.about"),
      description: t("reports.wizard.about_description"),
      isBusy: isLoading,
      validate: () => (source ? undefined : t("reports.wizard.about_required")),
      content: (
        <WizardChoices
          options={SOURCES.map((value) => ({
            value,
            label: t(`reports.source.${value}`),
            description: t(`reports.wizard.${value}`),
          }))}
          value={source}
          onChange={(value) => {
            setSource(value);
            setStart(undefined);
          }}
        />
      ),
    },
  ];
  // One way to start is no question
  if (!source || starts.length > 1)
    steps.push({
      id: "start",
      title: t("reports.wizard.start"),
      description: t("reports.wizard.start_description"),
      content: (
        <WizardChoices
          options={starts.map(({ key }) => ({
            value: key,
            label: t(`reports.start.${key}`),
            description: t(`reports.start.${key}_description`),
          }))}
          value={picked?.key}
          onChange={setStart}
        />
      ),
    });

  const handleSubmit = () => {
    const params = new URLSearchParams({ source: source ?? "", start: picked?.key ?? "" });
    router.push(`${getReportUrl(workspaceSlug, "new")}?${params.toString()}`);
    // The report opens on its own page, so there's no last screen here
    return new Promise<undefined>(() => {});
  };

  return (
    <Wizard
      isOpen={isOpen}
      title={t("reports.wizard.title")}
      steps={steps}
      submitLabel={t("reports.wizard.submit")}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={onRestart}
      hasChanges={false}
      done={{ title: t("reports.wizard.title"), primaryAction: { label: t("close"), onClick: onClose } }}
    />
  );
}

/** Two questions, and there's a report with numbers in it. */
export function NewReportWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <NewReportSteps key={run} {...props} onRestart={restart} />;
}
