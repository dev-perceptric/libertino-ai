/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { useWizardRun, Wizard, WizardChoices, WizardInput } from "@plane/blocks/wizard";
import type { TWizardStep } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffKindSettings, TTimeOffSettings } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { useReloadAll } from "../use-reload";
import { getEndAfter, useMonthDays } from "./month-day";
import { toDays } from "./numbers";

const timeOffService = new TimeOffService();

/** The usual starts. Any other day can be picked in the settings. */
const YEAR_STARTS = ["01-01", "04-01", "07-01", "09-01"];
/** How long people have for the days they keep. */
const MONTHS_TO_USE = 3;

type Props = {
  workspaceSlug: string;
  settings: TTimeOffSettings;
  /** Holidays, or whatever kind has a number of days. */
  kind: TTimeOffKindSettings;
  isOpen: boolean;
  onClose: () => void;
};

function SetupSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, settings, kind, isOpen, onClose, onRestart } = props;
  // states
  const [perYear, setPerYear] = useState(String(kind.per_year ?? ""));
  const [starts, setStarts] = useState(settings.year_starts);
  const [keeps, setKeeps] = useState(kind.carry_limit > 0 ? "some" : "none");
  const [carry, setCarry] = useState(String(kind.carry_limit || ""));
  const [asks, setAsks] = useState(kind.needs_approval ? "yes" : "no");
  // hooks
  const router = useAppRouter();
  const reload = useReloadAll(workspaceSlug);
  const { formatMonthDay } = useMonthDays();
  const { t } = useTranslation();
  // derived values
  const carryUntil = getEndAfter(starts, MONTHS_TO_USE);
  const checkDays = (text: string) => (toDays(text) === undefined ? t("time_off.kinds.number_required") : undefined);

  const steps: TWizardStep[] = [
    {
      id: "days",
      title: t("time_off.setup.days"),
      description: t("time_off.setup.days_hint"),
      shortcut: "enter",
      validate: () => checkDays(perYear),
      content: <WizardInput name="days" inputMode="decimal" value={perYear} onChange={setPerYear} />,
    },
    {
      id: "year",
      title: t("time_off.setup.year"),
      description: t("time_off.setup.year_hint"),
      shortcut: "mod-enter",
      content: (
        <WizardChoices
          options={[...new Set([...YEAR_STARTS, settings.year_starts])].map((value) => ({
            value,
            label: formatMonthDay(value),
          }))}
          value={starts}
          onChange={setStarts}
        />
      ),
    },
    {
      id: "keeps",
      title: t("time_off.setup.keeps"),
      shortcut: "mod-enter",
      content: (
        <WizardChoices
          options={[
            {
              value: "some",
              label: t("time_off.setup.keeps_some"),
              description: t("time_off.setup.keeps_some_hint", { day: formatMonthDay(carryUntil) }),
            },
            { value: "none", label: t("time_off.setup.keeps_none") },
          ]}
          value={keeps}
          onChange={setKeeps}
        />
      ),
    },
    ...(keeps === "some"
      ? [
          {
            id: "carry",
            title: t("time_off.setup.carry"),
            shortcut: "enter" as const,
            validate: () => checkDays(carry),
            content: <WizardInput name="carry" inputMode="decimal" value={carry} onChange={setCarry} />,
          },
        ]
      : []),
    {
      id: "asks",
      title: t("time_off.setup.asks"),
      shortcut: "mod-enter",
      content: (
        <WizardChoices
          options={[
            {
              value: "yes",
              label: t("time_off.setup.asks_yes"),
              description: t("time_off.setup.asks_yes_hint"),
            },
            { value: "no", label: t("time_off.setup.asks_no"), description: t("time_off.setup.asks_no_hint") },
          ]}
          value={asks}
          onChange={setAsks}
        />
      ),
    },
  ];

  const handleSubmit = async () => {
    try {
      // The year first, because the days belong to it
      await timeOffService.updateSettings(workspaceSlug, { year_starts: starts });
      await timeOffService.updateKind(workspaceSlug, kind.id, {
        per_year: toDays(perYear),
        from: "this_year",
        carry_limit: keeps === "some" ? toDays(carry) : 0,
        carry_until: carryUntil,
        needs_approval: asks === "yes",
      });
      await timeOffService.updateSettings(workspaceSlug, { is_set_up: true });
      return undefined;
    } catch (error) {
      return { message: getErrorMessage(error, t("client_portal.common.try_again")) };
    }
  };

  /** Only now, because the first steps leave the page as soon as they're done. */
  const finish = () => {
    onClose();
    void reload();
  };

  return (
    <Wizard
      isOpen={isOpen}
      title={t("time_off.setup.title")}
      steps={steps}
      submitLabel={t("time_off.setup.submit")}
      onSubmit={handleSubmit}
      onClose={finish}
      onClosed={onRestart}
      hasChanges={false}
      done={{
        title: t("time_off.setup.done"),
        description: t("time_off.setup.done_hint"),
        primaryAction: { label: t("time_off.setup.close"), onClick: finish },
        secondaryAction: {
          label: t("time_off.setup.managers"),
          onClick: () => {
            finish();
            router.push(`/${workspaceSlug}/settings/approvals/`);
          },
        },
      }}
    />
  );
}

/** A few questions, so everyone's days are right from the start. */
export function SetupWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <SetupSteps key={run} {...props} onRestart={restart} />;
}
