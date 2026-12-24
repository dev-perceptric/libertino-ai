/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { Tab, Tabs, TabsList, TabsPanel } from "@makeplane/propel/components/tabs";
import { CopyOutline, DeleteOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TAutomationRuleDetail, TRuleOptions } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useAutomationRule, useAutomationRules, useRuleOptions, useRulesAccess } from "@/hooks/use-automation-rules";
// local imports
import { getAbout, getBuilderPath, getContent, getNewContent } from "../content";
import { HistoryTab } from "../history-tab";
import { AllPausedBanner } from "../pause-all";
import { DeleteRuleDialog } from "../rule-dialogs";
import { RulePause } from "../rule-pause";
import { useWhere } from "../rule-row";
import { RuleSentence } from "../rule-sentence";
import { RuleStateBadge } from "../rule-state";
import { RuleThingsProvider, useRuleThings, useRuleThingsValue } from "../rule-things";
import { RunsTab } from "../runs-tab";
import { TestPanel } from "../test-panel";
import { usePlaces } from "../use-places";
import { FIX_PARAM, useRuleActions } from "../use-rule-actions";
import { RuleEditor } from "./rule-editor";

const NEW = "new";
const PROJECT_PARAM = "project";
const GONE_STATUSES = new Set([403, 404]);
const TABS = ["rule", "runs", "history"] as const;
type TTab = (typeof TABS)[number];
const isTab = (value: unknown): value is TTab => TABS.some((tab) => tab === value);

type HeadProps = {
  rule: TAutomationRuleDetail;
  about: string | undefined;
  isDirty: boolean;
  onChanged: (rule: TAutomationRuleDetail) => void;
};

/** The name of a saved rule, with everything someone can do with it. */
const RuleHead = observer(function RuleHead(props: HeadProps) {
  const { rule, about, isDirty, onChanged } = props;
  // states
  const [isTesting, setIsTesting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  // router
  const router = useAppRouter();
  // hooks
  const { t } = useTranslation();
  const { workspaceSlug } = useRuleThings();
  const getWhere = useWhere();
  const { isBusy, turnOn, turnOff, copy, remove } = useRuleActions(workspaceSlug);
  // derived values
  const isPaused = rule.state === "paused";
  const facts = [
    getWhere(rule),
    rule.owner ? t("automation_rules.builder.owner", { name: rule.owner.name }) : t("automation_rules.row.no_owner"),
  ];

  const handleSwitch = async (isOn: boolean) => {
    const saved = await (isOn ? turnOn(rule) : turnOff(rule));
    if (saved) onChanged(saved);
  };

  const handleCopy = async () => {
    const saved = await copy(rule);
    if (saved) router.push(getBuilderPath(workspaceSlug, saved.id));
  };

  const handleDelete = async () => {
    if (await remove(rule)) router.push(`/${workspaceSlug}/settings/automations/`);
  };

  return (
    <div className="flex flex-col gap-4">
      <TestPanel rule={rule} about={about} isOpen={isTesting} onClose={() => setIsTesting(false)} />
      <DeleteRuleDialog
        name={rule.name}
        isOpen={isDeleting}
        isBusy={isBusy}
        onClose={() => setIsDeleting(false)}
        onDelete={() => void handleDelete()}
      />
      <div className="flex flex-col gap-4 @2xl:flex-row @2xl:items-start @2xl:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 text-h3-medium break-words text-primary">{rule.name}</h2>
            <RuleStateBadge state={rule.state} />
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-body-xs-regular text-tertiary">
            {facts.map((fact) => (
              <li key={fact} className="min-w-0 break-words">
                {fact}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-3">
          {rule.can_switch && !isPaused && (
            <SwitchField
              size="lg"
              switchSize="md"
              label={t(`automation_rules.state.${rule.state}`)}
              checked={rule.state === "on"}
              disabled={isBusy || isDirty}
              onCheckedChange={(isOn) => void handleSwitch(isOn)}
            />
          )}
          {rule.can_edit && (
            <>
              <Button
                variant="secondary"
                size="lg"
                stretch="auto"
                label={t("automation_rules.test.action")}
                disabled={isDirty}
                aria-describedby={isDirty ? "test-save-first" : undefined}
                onClick={() => setIsTesting(true)}
              />
              <Menu>
                <MenuTrigger
                  render={
                    <IconButton
                      variant="ghost"
                      size="lg"
                      aria-label={t("automation_rules.row.actions", { name: rule.name })}
                      icon={<Icon icon={MoreHorizontalOutline} />}
                    />
                  }
                />
                <MenuContent side="bottom" align="end">
                  <MenuItem
                    icon={<Icon icon={CopyOutline} />}
                    label={t("automation_rules.action.copy")}
                    disabled={isDirty}
                    onClick={() => void handleCopy()}
                  />
                  <MenuSeparator />
                  <MenuItem
                    variant="danger"
                    icon={<Icon icon={DeleteOutline} />}
                    label={t("automation_rules.action.delete")}
                    onClick={() => setIsDeleting(true)}
                  />
                </MenuContent>
              </Menu>
            </>
          )}
        </div>
      </div>
      {isDirty && rule.can_edit && (
        <p id="test-save-first" className="text-body-xs-regular text-tertiary">
          {t("automation_rules.test.save_first")}
        </p>
      )}
      <AllPausedBanner workspaceSlug={workspaceSlug} />
      {isPaused && <RulePause isInBuilder workspaceSlug={workspaceSlug} rule={rule} onChanged={onChanged} />}
    </div>
  );
});

type SavedProps = {
  workspaceSlug: string;
  rule: TAutomationRuleDetail;
  options: TRuleOptions;
  onChanged: (rule: TAutomationRuleDetail) => void;
  onReload: () => void;
};

const SavedRule = observer(function SavedRule(props: SavedProps) {
  const { workspaceSlug, rule, options, onChanged, onReload } = props;
  // states
  const [tab, setTab] = useState<TTab>("rule");
  const [isDirty, setIsDirty] = useState(false);
  // hooks
  const { t } = useTranslation();
  const isFixing = useSearchParams().has(FIX_PARAM);
  const things = useRuleThingsValue(workspaceSlug, rule.names);
  // derived values
  const about = getAbout(rule.trigger, options);

  return (
    <RuleThingsProvider value={things}>
      <div className="@container relative flex w-full flex-col gap-6">
        <RuleHead rule={rule} about={about} isDirty={isDirty} onChanged={onChanged} />
        <Tabs variant="contained" stretch="auto" value={tab} onValueChange={(value) => isTab(value) && setTab(value)}>
          <TabsList aria-label={rule.name}>
            {TABS.map((key) => (
              <Tab key={key} value={key} label={t(`automation_rules.builder.tabs.${key}`)} />
            ))}
          </TabsList>
          {/* What someone typed stays there while they look at the other tabs */}
          <TabsPanel value="rule" keepMounted>
            <div className="@container pt-4">
              {rule.can_edit ? (
                <RuleEditor
                  key={rule.id}
                  workspaceSlug={workspaceSlug}
                  rule={rule}
                  startContent={getContent(rule)}
                  options={options}
                  isFixing={isFixing}
                  onSaved={onChanged}
                  onReload={onReload}
                  onDirtyChange={setIsDirty}
                />
              ) : (
                <div className="flex flex-col gap-4">
                  <div className="rounded-lg border border-subtle bg-surface-1 p-4">
                    <RuleSentence content={rule} writer={things.writer} about={about} />
                  </div>
                  <p className="text-body-xs-regular text-tertiary">{t("automation_rules.read_only")}</p>
                </div>
              )}
            </div>
          </TabsPanel>
          <TabsPanel value="runs">
            <div className="@container pt-4">
              <RunsTab rule={rule} />
            </div>
          </TabsPanel>
          <TabsPanel value="history">
            <div className="@container pt-4">
              <HistoryTab rule={rule} />
            </div>
          </TabsPanel>
        </Tabs>
      </div>
    </RuleThingsProvider>
  );
});

type Props = { workspaceSlug: string; ruleId: string };

/** The page of one rule, and of a new one. */
export const RulePage = observer(function RulePage(props: Props) {
  const { workspaceSlug, ruleId } = props;
  // states
  const [version, setVersion] = useState(0);
  // router
  const router = useAppRouter();
  const projectId = useSearchParams().get(PROJECT_PARAM) ?? undefined;
  // hooks
  const { t } = useTranslation();
  const isNew = ruleId === NEW;
  const { isKnown, canView } = useRulesAccess(workspaceSlug);
  const { isAdmin } = usePlaces(workspaceSlug);
  const { data: rule, error, mutate } = useAutomationRule(workspaceSlug, isNew ? undefined : ruleId);
  const { data: list, error: listError } = useAutomationRules(workspaceSlug, projectId);
  const { data: options, error: optionsError, mutate: retryOptions } = useRuleOptions(workspaceSlug);

  if (isKnown && !canView) return <NotAuthorizedView section="settings" className="h-auto" />;

  const goBack = () => router.push(`/${workspaceSlug}/settings/automations/`);
  const status = (error as { status?: number } | undefined)?.status;

  if (error && !rule && GONE_STATUSES.has(status ?? 0))
    return (
      <EmptyStateCompact
        assetKey="automation"
        title={t("automation_rules.builder.gone")}
        description={t("automation_rules.builder.gone_description")}
        actions={[{ label: t("automation_rules.builder.back"), variant: "secondary", onClick: goBack }]}
        rootClassName="py-16"
      />
    );
  if ((error && !rule) || (optionsError && !options))
    return (
      <PortalLoadError
        onRetry={() => {
          void mutate();
          void retryOptions();
        }}
      />
    );
  if (!options) return <PortalListLoader />;

  if (isNew) {
    if (!list) return listError ? <PortalLoadError onRetry={() => router.refresh()} /> : <PortalListLoader />;
    if (!list.can_create)
      return <Banner placement="inline" variant="neutral" title={t("automation_rules.read_only")} />;
    return (
      <div className="@container relative flex w-full flex-col gap-6">
        <h2 className="text-h3-medium text-primary">{t("automation_rules.builder.new_title")}</h2>
        <RuleEditor
          workspaceSlug={workspaceSlug}
          rule={undefined}
          startContent={getNewContent(isAdmin, projectId)}
          options={options}
          isFixing={false}
          onSaved={(saved) => router.replace(getBuilderPath(workspaceSlug, saved.id))}
          onReload={goBack}
          onDirtyChange={() => undefined}
        />
      </div>
    );
  }

  if (!rule) return <PortalListLoader />;

  const handleReload = async () => {
    await mutate();
    setVersion((current) => current + 1);
  };

  return (
    <SavedRule
      key={`${rule.id}-${version}`}
      workspaceSlug={workspaceSlug}
      rule={rule}
      options={options}
      onChanged={(saved) => void mutate(saved, { revalidate: false })}
      onReload={() => void handleReload()}
    />
  );
});
