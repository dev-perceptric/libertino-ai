/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Drawer, DrawerDescription, DrawerPanel, DrawerTitle } from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import {
  CloseCircleOutline,
  CloseOutline,
  HelpOutline,
  SearchOutline,
  TickCircleOutline,
} from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TAutomationRuleDetail, TRuleChecked, TRuleGroup, TRuleTrial, TRuleTrialStep } from "@plane/types";
// components
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { getErrorMessage, showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import useDebounce from "@/hooks/use-debounce";
// services
import { AutomationRulesService } from "@/services/automation-rules.service";
// local imports
import { isGroup } from "./content";
import { describeReason } from "./notes";
import { MessagePreview, StepLines } from "./result-parts";
import { useRuleThings } from "./rule-things";

const rulesService = new AutomationRulesService();

const SEARCH_DELAY_MS = 300;
const STEP_VARIANTS = { would: "success", skipped: "neutral", failed: "danger" } as const;
const STEP_LABELS = { would: "would", skipped: "skipped", failed: "error" } as const;

type CheckedProps = {
  title: string;
  checked: TRuleChecked[];
  group: TRuleGroup | undefined;
  about: string | undefined;
};

/** Each comparison with a tick or a cross. */
function CheckedList(props: CheckedProps) {
  const { title, checked, group, about } = props;
  // hooks
  const { t } = useTranslation();
  const { writer } = useRuleThings();

  if (!checked.length || !group) return null;

  const getCondition = ([first, second]: number[]) => {
    const item = group.items[first ?? 0];
    if (!item) return undefined;
    return isGroup(item) ? item.items[second ?? 0] : item;
  };

  return (
    <section className="flex flex-col gap-2">
      <h4 className="text-body-sm-medium text-primary">{title}</h4>
      <ul className="flex flex-col gap-2">
        {checked.map(({ path, is_true, cannot_tell }) => {
          const condition = getCondition(path);
          const result = is_true ? "is_true" : "is_false";
          return (
            <li key={path.join()} className="flex items-start gap-2 text-body-xs-regular text-primary">
              {cannot_tell && <HelpOutline aria-hidden className="mt-0.5 size-4 shrink-0 text-tertiary" />}
              {!cannot_tell &&
                (is_true ? (
                  <TickCircleOutline aria-hidden className="mt-0.5 size-4 shrink-0 text-success-primary" />
                ) : (
                  <CloseCircleOutline aria-hidden className="mt-0.5 size-4 shrink-0 text-danger-primary" />
                ))}
              <span className="min-w-0 break-words">
                {condition && writer.condition(condition, about)}
                <span className="block text-caption-md-regular text-tertiary">
                  {t(`automation_rules.test.${cannot_tell ? "cannot_tell" : result}`)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type StepProps = { step: TRuleTrialStep; onSend: () => Promise<void> };

function TrialStep({ step, onSend }: StepProps) {
  // states
  const [isSending, setIsSending] = useState(false);
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const notes = [...(step.code ? [{ code: step.code, params: step.params }] : []), ...step.notes];

  const handleSend = async () => {
    setIsSending(true);
    try {
      await onSend();
    } finally {
      setIsSending(false);
    }
  };

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-subtle p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body-xs-medium text-primary">{t(`automation_rules.do.${step.do}`)}</span>
        <Badge
          size="sm"
          variant={STEP_VARIANTS[step.state]}
          label={t(`automation_rules.test.${STEP_LABELS[step.state]}`)}
        />
      </div>
      <StepLines notes={notes} changes={step.changes} />
      <MessagePreview messages={step.messages} step={step.do} />
      {Boolean(step.messages.length) && (
        <div>
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("automation_rules.test.send_to_me")}
            loading={isSending}
            onClick={() => void handleSend()}
          />
        </div>
      )}
    </li>
  );
}

type Props = {
  rule: TAutomationRuleDetail;
  about: string | undefined;
  isOpen: boolean;
  onClose: () => void;
};

const TestSteps = observer(function TestSteps({ rule, about }: Pick<Props, "rule" | "about">) {
  // states
  const [search, setSearch] = useState("");
  const [recordId, setRecordId] = useState<string>();
  const [isTesting, setIsTesting] = useState(false);
  const [tested, setTested] = useState<{ recordId: string | undefined; trial: TRuleTrial }>();
  const [error, setError] = useState<string>();
  // hooks
  const { t } = useTranslation();
  const { workspaceSlug, writer } = useRuleThings();
  const query = useDebounce(search.trim(), SEARCH_DELAY_MS);
  const {
    data: choice,
    error: loadError,
    mutate,
  } = useSWR(
    `AUTOMATION_RULE_TEST_${workspaceSlug}_${rule.id}_${rule.version}_${query}`,
    () => rulesService.testRecords(workspaceSlug, rule.id, query || undefined),
    { keepPreviousData: true, shouldRetryOnError: false }
  );

  if (!choice)
    return loadError ? (
      <Banner
        placement="inline"
        variant="danger"
        title={t("automation_rules.test.load_failed")}
        description={getErrorMessage(loadError, t("client_portal.common.try_again"))}
        actions={
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("client_portal.common.retry")}
            onClick={() => void mutate()}
          />
        }
      />
    ) : (
      <PortalListLoader />
    );

  if (choice.needs_record && !choice.records.length && !query)
    return (
      <EmptyStateCompact
        assetKey="automation"
        title={t("automation_rules.test.no_records")}
        description={t("automation_rules.test.no_records_description")}
        rootClassName="py-10"
      />
    );

  const picked = choice.records.find(({ id }) => id === recordId)?.id ?? choice.records[0]?.id;
  const pickedId = choice.needs_record ? picked : undefined;
  // Searching can pick another record. A result only counts for the one it was made with
  const trial = tested && tested.recordId === pickedId ? tested.trial : undefined;

  const handleTest = async () => {
    setIsTesting(true);
    setError(undefined);
    try {
      setTested({ recordId: pickedId, trial: await rulesService.test(workspaceSlug, rule.id, pickedId) });
    } catch (e) {
      setTested(undefined);
      setError(getErrorMessage(e, t("client_portal.common.try_again")));
    } finally {
      setIsTesting(false);
    }
  };

  const handleSend = async (index: number) => {
    try {
      await rulesService.sendToMe(workspaceSlug, rule.id, index, pickedId);
      setToast({ type: "success", title: t("automation_rules.test.sent") });
    } catch (e) {
      showErrorToast(t("automation_rules.test.not_sent"), e, t("client_portal.common.try_again"));
    }
  };

  const noMatchText = trial?.reason.code
    ? describeReason(t, writer, { code: trial.reason.code, params: trial.reason.params }, about)
    : undefined;

  return (
    <div className="flex flex-col gap-6">
      {choice.needs_record && (
        <div className="flex flex-col gap-3">
          <InputField
            size="lg"
            orientation="vertical"
            type="search"
            aria-label={t("automation_rules.test.search")}
            placeholder={t("automation_rules.test.search")}
            startIcon={<Icon icon={SearchOutline} tint="tertiary" />}
            value={search}
            onChange={({ target }) => {
              setSearch(target.value);
              setError(undefined);
            }}
          />
          {choice.records.length ? (
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            <div tabIndex={0} className="max-h-60 overflow-y-auto rounded-lg border border-subtle p-3">
              <RadioGroupField
                size="lg"
                density="comfortable"
                name="record"
                label={t("automation_rules.test.record")}
                value={picked}
                onValueChange={(id) => {
                  setRecordId(id);
                  setError(undefined);
                }}
              >
                {choice.records.map(({ id, name, detail }) => (
                  <RadioGroupFieldOption key={id} value={id} label={name} description={detail || undefined} />
                ))}
              </RadioGroupField>
            </div>
          ) : (
            <p className="text-body-xs-regular text-tertiary">{t("automation_rules.test.no_results")}</p>
          )}
        </div>
      )}
      <div>
        <Button
          variant="primary"
          size="lg"
          stretch="auto"
          label={t("automation_rules.test.run")}
          loading={isTesting}
          disabled={choice.needs_record && !picked}
          onClick={() => void handleTest()}
        />
      </div>
      <div aria-live="polite" className="flex flex-col gap-6">
        {error && (
          <Banner placement="inline" variant="danger" title={t("automation_rules.test.failed")} description={error} />
        )}
        {trial && (
          <>
            <Banner
              placement="inline"
              variant={trial.matches ? "info" : "neutral"}
              title={t(`automation_rules.test.${trial.matches ? "matches" : "no_match"}`)}
              description={trial.matches ? undefined : noMatchText}
            />
            <CheckedList
              title={t("automation_rules.test.list_conditions")}
              checked={trial.list_conditions}
              group={rule.trigger.each?.conditions}
              about={about}
            />
            <CheckedList
              title={t("automation_rules.test.conditions")}
              checked={trial.conditions}
              group={rule.conditions}
              about={about}
            />
            {Boolean(trial.steps.length) && (
              <section className="flex flex-col gap-2">
                <h4 className="text-body-sm-medium text-primary">{t("automation_rules.test.steps")}</h4>
                {!trial.matches && (
                  <p className="text-body-xs-regular text-tertiary">{t("automation_rules.test.no_match_steps")}</p>
                )}
                <ol className="flex flex-col gap-3">
                  {trial.steps.map((step, index) => (
                    // Steps of a test never change place
                    // eslint-disable-next-line react/no-array-index-key
                    <TrialStep key={index} step={step} onSend={() => handleSend(index)} />
                  ))}
                </ol>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
});

/** Tries a saved rule with a real record. Nothing changes and nothing is sent. */
export function TestPanel(props: Props) {
  const { rule, about, isOpen, onClose } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <Drawer modal open={isOpen} swipeDirection="right" onOpenChange={(open) => !open && onClose()}>
      <DrawerPanel side="end" variant="overlay" size="md" backdrop>
        <div className="-mx-4 flex min-h-0 flex-1 flex-col md:mx-0">
          <div className="flex items-start justify-between gap-4 border-b border-subtle pb-4">
            <div className="flex min-w-0 flex-col gap-1">
              <DrawerTitle>{t("automation_rules.test.title")}</DrawerTitle>
              <DrawerDescription>{t("automation_rules.test.description")}</DrawerDescription>
            </div>
            <IconButton
              variant="ghost"
              size="lg"
              aria-label={t("automation_rules.test.close")}
              icon={<Icon icon={CloseOutline} />}
              onClick={onClose}
            />
          </div>
          <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pt-5">
            <TestSteps rule={rule} about={about} />
          </div>
        </div>
      </DrawerPanel>
    </Drawer>
  );
}
