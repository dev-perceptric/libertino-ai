/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { SelectField } from "@makeplane/propel/components/select-field";
import { ChevronDownOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TAutomationRule, TRuleRun, TRuleRunState } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { useRuleRuns } from "@/hooks/use-automation-rules";
// services
import { AutomationRulesService } from "@/services/automation-rules.service";
// local imports
import { describeReason, describeStart, describeStep, getChanges, getStepNotes } from "./notes";
import { StepLines } from "./result-parts";
import { RunStateBadge } from "./rule-state";
import { useRuleThings } from "./rule-things";
import { useMoment } from "./use-moment";

const rulesService = new AutomationRulesService();

const ALL = "all";
const FILTERS: TRuleRunState[] = ["done", "skipped", "failed", "waiting"];
const COUNTS: TRuleRunState[] = ["done", "skipped", "failed", "waiting"];
const isRunState = (value: string | null): value is TRuleRunState => FILTERS.some((state) => state === value);

/** Records with a page of their own. Work items and reviews start with their key, such as "WEB-4 Homepage". */
const RECORD_PATHS: Record<string, ((run: TRuleRun) => string) | undefined> = {
  work_item: ({ record_name }) => `browse/${record_name.split(" ")[0]}/`,
  review: ({ record_name }) => `browse/${record_name.split(" ")[0]}/`,
  project: ({ record_id }) => `projects/${record_id}/overview/`,
  client: ({ record_id }) => `clients/${record_id}/`,
  budget: ({ record_id }) => `budgets/${record_id}/`,
};

type RunProps = {
  run: TRuleRun;
  ruleId: string;
  onRetried: () => void;
};

const RunSteps = observer(function RunSteps({ run }: { run: TRuleRun }) {
  // hooks
  const { t } = useTranslation();
  const { writer } = useRuleThings();

  if (!run.steps.length) return null;

  return (
    <ol className="flex flex-col gap-3">
      {run.steps.map((step, index) => (
        // Steps of a run never change place
        // eslint-disable-next-line react/no-array-index-key
        <li key={index} className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <RunStateBadge state={step.state} />
            <span className="min-w-0 text-body-xs-regular break-words text-primary">
              {describeStep(t, writer, step)}
            </span>
          </div>
          <StepLines notes={getStepNotes(step)} changes={getChanges(step)} />
        </li>
      ))}
    </ol>
  );
});

const Run = observer(function Run(props: RunProps) {
  const { run, ruleId, onRetried } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  // hooks
  const detailsId = useId();
  const { t } = useTranslation();
  const { workspaceSlug, writer } = useRuleThings();
  const formatMoment = useMoment();
  // derived values
  const start = describeStart(t, run);
  const name = run.record_name || t("automation_rules.runs.whole_list");
  const getPath = run.record_id ? RECORD_PATHS[run.record_type] : undefined;
  const counts = COUNTS.filter((state) => run.counts?.[state]).map((state) =>
    t(`automation_rules.runs.counts.${state}`, { count: run.counts?.[state] })
  );
  const hasDetails = Boolean(run.steps.length || run.counts || getPath || start);

  const handleRetry = async () => {
    setIsRetrying(true);
    try {
      await rulesService.retry(workspaceSlug, run.id);
      setToast({ type: "success", title: t("automation_rules.runs.retried") });
      onRetried();
    } catch (error) {
      showErrorToast(t("automation_rules.runs.not_retried"), error, t("client_portal.common.try_again"));
    } finally {
      setIsRetrying(false);
    }
  };

  return (
    <li className="flex flex-col gap-3 border-b border-subtle px-4 py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={detailsId}
          disabled={!hasDetails}
          onClick={() => setIsOpen(!isOpen)}
          className="flex min-h-8 min-w-0 flex-1 items-start gap-2 rounded-sm text-left outline-none focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
        >
          <ChevronDownOutline
            aria-hidden
            className={cn(
              "mt-0.5 size-4 shrink-0 text-tertiary transition-transform motion-reduce:transition-none",
              !isOpen && "-rotate-90",
              !hasDetails && "invisible"
            )}
          />
          <span className="flex min-w-0 flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 text-body-xs-medium break-words text-primary">{name}</span>
              <RunStateBadge state={run.state} />
            </span>
            {run.reason.code && (
              <span className="text-body-xs-regular break-words text-secondary">
                {describeReason(t, writer, run.reason, run.record_type)}
              </span>
            )}
            {Boolean(counts.length) && (
              <span className="text-body-xs-regular text-secondary">{writer.list(counts)}</span>
            )}
            <time dateTime={run.at} className="text-caption-md-regular text-tertiary">
              {formatMoment(run.at)}
            </time>
          </span>
        </button>
        {run.can_retry && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("automation_rules.runs.retry")}
            loading={isRetrying}
            onClick={() => void handleRetry()}
          />
        )}
      </div>
      <div id={detailsId} hidden={!isOpen} className="pl-6">
        {isOpen && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption-md-regular text-tertiary">
              {start && <span>{start}</span>}
              {getPath && (
                <Link href={`/${workspaceSlug}/${getPath(run)}`} className="text-accent-primary hover:underline">
                  {t("automation_rules.runs.open_record", { name })}
                </Link>
              )}
            </div>
            <RunSteps run={run} />
            {run.counts && <RunList ruleId={ruleId} parentId={run.id} />}
          </div>
        )}
      </div>
    </li>
  );
});

type ListProps = { ruleId: string; state?: TRuleRunState; parentId?: string; empty?: React.ReactNode };

const RunList = observer(function RunList(props: ListProps) {
  const { ruleId, state, parentId, empty } = props;
  // hooks
  const { t } = useTranslation();
  const { workspaceSlug } = useRuleThings();
  const { runs, error, mutate, hasMore, isLoadingMore, loadMore } = useRuleRuns(workspaceSlug, ruleId, state, parentId);

  if (!runs) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  if (!runs.length) return empty;

  return (
    <div className="flex flex-col items-start gap-3">
      <ul className="flex w-full flex-col rounded-lg border border-subtle bg-surface-1">
        {runs.map((run) => (
          <Run key={run.id} run={run} ruleId={ruleId} onRetried={() => void mutate()} />
        ))}
      </ul>
      {hasMore && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={ChevronDownOutline} />}
          label={t("automation_rules.action.more")}
          loading={isLoadingMore}
          onClick={loadMore}
        />
      )}
    </div>
  );
});

/** What the rule did, newest first. */
export const RunsTab = observer(function RunsTab({ rule }: { rule: TAutomationRule }) {
  // states
  const [filter, setFilter] = useState<TRuleRunState>();
  // hooks
  const { t } = useTranslation();
  // derived values
  const emptyKey = rule.state === "on" ? "empty_on" : "empty_description";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-full @md:w-52 [&_.min-w-72]:min-w-0">
          <SelectField
            size="lg"
            label={t("automation_rules.runs.filter")}
            options={[
              { value: ALL, label: t("automation_rules.runs.all") },
              ...FILTERS.map((state) => ({ value: state, label: t(`automation_rules.runs.state.${state}`) })),
            ]}
            value={filter ?? ALL}
            onValueChange={(value) => setFilter(isRunState(value) ? value : undefined)}
          />
        </div>
        <p className="text-caption-md-regular text-tertiary">{t("automation_rules.runs.kept")}</p>
      </div>
      <RunList
        key={filter ?? ALL}
        ruleId={rule.id}
        state={filter}
        empty={
          <EmptyStateCompact
            assetKey="automation"
            title={t(`automation_rules.runs.${filter ? "empty_filter" : "empty"}`)}
            description={t(`automation_rules.runs.${filter ? "empty_filter_description" : emptyKey}`)}
            rootClassName="rounded-lg border border-subtle bg-surface-1 px-4 py-10"
          />
        }
      />
    </div>
  );
});
