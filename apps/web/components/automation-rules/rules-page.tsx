/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Tab, Tabs, TabsList, TabsPanel } from "@makeplane/propel/components/tabs";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { SettingsHeading } from "@/components/settings/heading";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useAutomationRules, useRuleOptions, useRulesAccess } from "@/hooks/use-automation-rules";
// local imports
import { getBuilderPath } from "./content";
import { AllPausedBanner, PauseAllButton } from "./pause-all";
import { Recipes } from "./recipes";
import { RuleRow } from "./rule-row";
import { RuleThingsProvider, useRuleThingsValue } from "./rule-things";

const TABS = ["rules", "recipes"] as const;
type TTab = (typeof TABS)[number];
const isTab = (value: unknown): value is TTab => TABS.some((tab) => tab === value);

type Props = {
  workspaceSlug: string;
  /** Shows the rules that work in this project */
  projectId?: string;
};

/** The rules of a workspace or of one project, and the ready-made ones to start with. */
export const RulesPage = observer(function RulesPage(props: Props) {
  const { workspaceSlug, projectId } = props;
  // states
  const [tab, setTab] = useState<TTab>("rules");
  const [deletedAt, setDeletedAt] = useState<number>();
  // refs
  const listRef = useRef<HTMLDivElement>(null);
  // router
  const router = useAppRouter();
  // hooks
  const { t } = useTranslation();
  const { isKnown, canView } = useRulesAccess(workspaceSlug);
  const { data, error, mutate } = useAutomationRules(workspaceSlug, projectId);
  const { data: options } = useRuleOptions(workspaceSlug);
  const things = useRuleThingsValue(workspaceSlug, data?.names);
  // derived values
  const canCreate = Boolean(data?.can_create);

  // The keyboard goes on with the rule that took the place of the deleted one, or with the list itself
  useEffect(() => {
    if (deletedAt === undefined) return;
    const links = listRef.current?.querySelectorAll<HTMLElement>("li h4 a");
    (links?.[deletedAt] ?? listRef.current)?.focus();
    setDeletedAt(undefined);
  }, [deletedAt]);

  if (isKnown && !canView) return <NotAuthorizedView section="settings" className="h-auto" />;

  const openNew = () => router.push(getBuilderPath(workspaceSlug, "new", projectId));

  const getRules = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (!data.automations.length)
      return (
        <EmptyStateCompact
          assetKey="automation"
          title={t("automation_rules.empty.title")}
          description={t(`automation_rules.empty.${canCreate ? "description" : "read_only"}`)}
          actions={
            canCreate
              ? [
                  {
                    label: t("automation_rules.empty.browse"),
                    variant: "primary",
                    onClick: () => setTab("recipes"),
                  },
                  { label: t("automation_rules.new"), variant: "secondary", onClick: openNew },
                ]
              : undefined
          }
          rootClassName="rounded-lg border border-subtle bg-surface-1 px-4 py-10"
        />
      );
    return (
      <ul className="flex flex-col rounded-lg border border-subtle bg-surface-1">
        {data.automations.map((rule, index) => (
          <RuleRow
            key={rule.id}
            rule={rule}
            options={options}
            canCreate={canCreate}
            projectId={projectId}
            onDeleted={() => setDeletedAt(index)}
          />
        ))}
      </ul>
    );
  };

  return (
    <RuleThingsProvider value={things}>
      <div className="@container relative flex w-full flex-col gap-6">
        <SettingsHeading
          title={t(projectId ? "automation_rules.project_title" : "automation_rules.title")}
          description={t(projectId ? "automation_rules.project_description" : "automation_rules.description")}
          control={
            canCreate ? (
              <div className="flex shrink-0 flex-wrap gap-2">
                {!projectId && Boolean(data?.automations.length) && <PauseAllButton workspaceSlug={workspaceSlug} />}
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("automation_rules.new")}
                  onClick={openNew}
                />
              </div>
            ) : undefined
          }
        />
        <AllPausedBanner workspaceSlug={workspaceSlug} />
        {data && !canCreate && <p className="text-body-xs-regular text-tertiary">{t("automation_rules.read_only")}</p>}
        {canCreate ? (
          <Tabs variant="contained" stretch="auto" value={tab} onValueChange={(value) => isTab(value) && setTab(value)}>
            <TabsList aria-label={t("automation_rules.title")}>
              {TABS.map((key) => (
                <Tab key={key} value={key} label={t(`automation_rules.tabs.${key}`)} />
              ))}
            </TabsList>
            <TabsPanel value="rules">
              <div
                ref={listRef}
                role="group"
                tabIndex={-1}
                aria-label={t("automation_rules.tabs.rules")}
                className="pt-4 outline-none"
              >
                {getRules()}
              </div>
            </TabsPanel>
            <TabsPanel value="recipes">
              <div className="pt-4">
                <Recipes projectId={projectId} options={options} />
              </div>
            </TabsPanel>
          </Tabs>
        ) : (
          getRules()
        )}
      </div>
    </RuleThingsProvider>
  );
});
