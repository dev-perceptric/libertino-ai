/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TMyDealStep } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useMySteps, useReloadDeals } from "@/hooks/use-deals";
// services
import { DealService } from "@/services/deal.service";
// local imports
import { NextStepDialog } from "./deal/next-step-dialog";
import { LateText } from "./deal-facts";
import { useShortDay } from "./helper";
import { winWizard } from "./opener";

const dealService = new DealService();

const PAGE = 10;

/** The next steps that wait for whoever is signed in. Without any, there's nothing to show. */
export const MyDealSteps = observer(function MyDealSteps(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [count, setCount] = useState(PAGE);
  const [ticked, setTicked] = useState<string>();
  const [asked, setAsked] = useState<TDealDetail>();
  const [isAsking, setIsAsking] = useState(false);
  // hooks
  const { data } = useMySteps(workspaceSlug, count);
  const reload = useReloadDeals();
  const formatDay = useShortDay();
  const { t } = useTranslation();

  const handleTick = async (step: TMyDealStep): Promise<void> => {
    setTicked(step.id);
    try {
      const deal = await dealService.updateStep(workspaceSlug, step.id, { is_done: true });
      await reload();
      if (deal.can_edit && deal.state === "open") {
        setAsked(deal);
        setIsAsking(true);
      }
    } catch (error) {
      showTimeError(t("deals.not_saved"), error, t("client_portal.common.try_again"));
    }
    setTicked(undefined);
  };

  // The question stays open after the last step was ticked
  const question = asked && (
    <NextStepDialog
      workspaceSlug={workspaceSlug}
      deal={asked}
      isOpen={isAsking}
      onSaved={() => void reload()}
      onClose={() => setIsAsking(false)}
    />
  );
  if (!data?.results.length) return question ?? null;
  return (
    <section aria-label={t("deals.steps.title")} className="space-y-2">
      <h3 className="text-16 font-medium">{t("deals.steps.title")}</h3>
      <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle bg-layer-2 px-4">
        {data.results.map((step) => {
          const isStart = step.kind === "start_work";
          const text = isStart ? t("deals.steps.start_work") : step.text;
          return (
            <li key={step.id} className="flex items-center gap-3 py-2.5">
              <Checkbox
                size="lg"
                aria-label={t("deals.steps.tick", { step: text })}
                checked={ticked === step.id}
                disabled={Boolean(ticked)}
                onCheckedChange={() => void handleTick(step)}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body-sm-regular break-words text-primary">{text}</span>
                <Link
                  href={`/${workspaceSlug}/deals/${step.deal.id}/`}
                  className="self-start text-body-xs-regular break-words text-tertiary hover:text-secondary hover:underline"
                >
                  {step.deal.name} · {step.client_name}
                </Link>
              </span>
              {step.due_on && (
                <LateText isLate={step.is_late} className="shrink-0 text-body-xs-regular text-tertiary">
                  {formatDay(step.due_on)}
                </LateText>
              )}
              {isStart && (
                <Button
                  variant="secondary"
                  size="sm"
                  stretch="auto"
                  label={t("deals.steps.start_work")}
                  onClick={() => winWizard.open({ id: step.deal.id, name: step.deal.name, isWon: true })}
                />
              )}
            </li>
          );
        })}
      </ul>
      {data.total > data.results.length && (
        <Button
          variant="ghost"
          size="sm"
          stretch="auto"
          label={t("time.report.show_more")}
          onClick={() => setCount((current) => current + PAGE)}
        />
      )}
      {question}
    </section>
  );
});
