/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { Switch } from "@makeplane/propel/components/switch";
import { CopyOutline, DeleteOutline, EditOutline, MoreHorizontalOutline, RulesOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TAutomationRule, TRuleOptions } from "@plane/types";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
// local imports
import { getAbout, getBuilderPath, getCopy } from "./content";
import { DeleteRuleDialog, RenameDialog } from "./rule-dialogs";
import { RulePause } from "./rule-pause";
import { RuleSentence } from "./rule-sentence";
import { RuleStateBadge } from "./rule-state";
import { useRuleThings } from "./rule-things";
import { useMoment } from "./use-moment";
import { useRuleActions } from "./use-rule-actions";

type Props = {
  rule: TAutomationRule;
  options: TRuleOptions | undefined;
  canCreate: boolean;
  /** The project whose settings show this list */
  projectId?: string;
  onDeleted: () => void;
};

/** Where a rule works, without naming projects the reader can't open. */
export const useWhere = () => {
  const { t } = useTranslation();
  const { nameOf, writer } = useRuleThings();
  return (rule: TAutomationRule): string => {
    if (rule.is_everywhere) return t("automation_rules.row.everywhere");
    const projects = rule.project_ids.map((id) => nameOf(id) ?? t("automation_rules.sentence.unknown"));
    const hidden = rule.hidden_projects ? [t("automation_rules.row.hidden", { count: rule.hidden_projects })] : [];
    const names = [...projects, ...hidden];
    return names.length ? writer.list(names) : t("automation_rules.row.no_project");
  };
};

/** A rule in the list: what it does, whether it's on, and what someone can do with it. */
export const RuleRow = observer(function RuleRow(props: Props) {
  const { rule, options, canCreate, projectId, onDeleted } = props;
  // states
  const [openDialog, setOpenDialog] = useState<"rename" | "delete">();
  // router
  const router = useAppRouter();
  // hooks
  const { workspaceSlug, writer } = useRuleThings();
  const { t } = useTranslation();
  const formatMoment = useMoment();
  const getWhere = useWhere();
  const { isBusy, turnOn, turnOff, rename, copy, remove } = useRuleActions(workspaceSlug);
  // derived values
  const path = getBuilderPath(workspaceSlug, rule.id);
  const isOn = rule.state === "on";
  const copied = canCreate ? getCopy(rule, projectId) : undefined;
  const closeDialog = () => setOpenDialog(undefined);
  const facts = [
    getWhere(rule),
    rule.owner ? t("automation_rules.row.owner", { name: rule.owner.name }) : t("automation_rules.row.no_owner"),
    rule.last_run
      ? t(`automation_rules.row.last_run.${rule.last_run.state}`, { date: formatMoment(rule.last_run.at) })
      : t("automation_rules.row.never"),
  ];

  const handleRename = async (name: string) => {
    if (await rename(rule, name)) closeDialog();
  };

  const handleDelete = async () => {
    if (!(await remove(rule))) return;
    closeDialog();
    onDeleted();
  };

  return (
    <li className="flex flex-col gap-3 border-b border-subtle px-4 py-4 last:border-b-0">
      {rule.can_edit && (
        <>
          <RenameDialog
            key={rule.version}
            name={rule.name}
            isOpen={openDialog === "rename"}
            isBusy={isBusy}
            onClose={closeDialog}
            onRename={(name) => void handleRename(name)}
          />
          <DeleteRuleDialog
            name={rule.name}
            isOpen={openDialog === "delete"}
            isBusy={isBusy}
            onClose={closeDialog}
            onDelete={() => void handleDelete()}
          />
        </>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-0.5">
          <h4 className="min-w-0 text-body-sm-medium break-words text-primary">
            <Link href={path} className="rounded-sm hover:underline">
              {rule.name}
            </Link>
          </h4>
          <RuleStateBadge state={rule.state} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {rule.can_switch && rule.state !== "paused" && (
            <Switch
              size="md"
              checked={isOn}
              disabled={isBusy}
              aria-label={t("automation_rules.state.switch", { name: rule.name })}
              onCheckedChange={(checked) => void (checked ? turnOn(rule) : turnOff(rule))}
            />
          )}
          {(rule.can_edit || copied) && (
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="md"
                    aria-label={t("automation_rules.row.actions", { name: rule.name })}
                    icon={<Icon icon={MoreHorizontalOutline} />}
                  />
                }
              />
              <MenuContent side="bottom" align="end">
                <MenuItem
                  icon={<Icon icon={RulesOutline} />}
                  label={t("automation_rules.action.open")}
                  onClick={() => router.push(path)}
                />
                {copied && (
                  <MenuItem
                    icon={<Icon icon={CopyOutline} />}
                    label={t("automation_rules.action.copy")}
                    onClick={() => void copy(copied)}
                  />
                )}
                {rule.can_edit && (
                  <>
                    <MenuItem
                      icon={<Icon icon={EditOutline} />}
                      label={t("automation_rules.action.rename")}
                      onClick={() => setOpenDialog("rename")}
                    />
                    <MenuSeparator />
                    <MenuItem
                      variant="danger"
                      icon={<Icon icon={DeleteOutline} />}
                      label={t("automation_rules.action.delete")}
                      onClick={() => setOpenDialog("delete")}
                    />
                  </>
                )}
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>
      <RuleSentence content={rule} writer={writer} about={options && getAbout(rule.trigger, options)} />
      {rule.state === "paused" && <RulePause workspaceSlug={workspaceSlug} rule={rule} />}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption-md-regular text-tertiary">
        {facts.map((fact) => (
          <li key={fact} className="min-w-0 break-words">
            {fact}
          </li>
        ))}
      </ul>
    </li>
  );
});
