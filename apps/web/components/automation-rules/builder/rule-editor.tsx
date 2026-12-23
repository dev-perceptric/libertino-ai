/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TAutomationRuleDetail, TRuleContent, TRuleMissing, TRuleOptions, TRuleWhere } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { useUser } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useRefreshRules } from "@/hooks/use-automation-rules";
import useReloadConfirmations from "@/hooks/use-reload-confirmation";
// services
import { AutomationRulesService, RuleError } from "@/services/automation-rules.service";
// local imports
import {
  clearWhatNoLongerFits,
  getAbout,
  getBuilderPath,
  getContent,
  getOffer,
  getOnlyProject,
  hasNewRule,
  hasPlace,
  isSameContent,
  MAX_NAME,
} from "../content";
import { focusFirst } from "../focus";
import { describeWarning, getPartId } from "../notes";
import { RuleSentence } from "../rule-sentence";
import { RuleThingsProvider, useRuleThingsValue } from "../rule-things";
import { usePlaces } from "../use-places";
import { useRuleActions } from "../use-rule-actions";
import { RuleEditorProvider } from "./editor-context";
import { IfCard } from "./if-card";
import { ThenCard } from "./then-card";
import { WhenCard } from "./when-card";
import { WhereCard } from "./where-card";

const rulesService = new AutomationRulesService();

const CONFLICT_STATUS = 409;
const NAME_ID = getPartId("name");

type Props = {
  workspaceSlug: string;
  /** Undefined for a new rule */
  rule: TAutomationRuleDetail | undefined;
  startContent: TRuleContent;
  options: TRuleOptions;
  /** Someone came here to fill in what's missing. */
  isFixing: boolean;
  onSaved: (rule: TAutomationRuleDetail) => void;
  onReload: () => void;
  /** Tells the page around it, which has the switch and the test */
  onDirtyChange: (isDirty: boolean) => void;
};

/** Whether something is no longer missing, because its part was changed. */
const isTouched = (item: TRuleMissing, before: TRuleContent, after: TRuleContent): boolean => {
  if (item.part === "where") return before.project_ids !== after.project_ids;
  if (item.part === "when") return before.trigger !== after.trigger;
  if (item.part === "if") return before.conditions !== after.conditions;
  if (item.index === null || before.actions.length !== after.actions.length) return before.actions !== after.actions;
  return before.actions[item.index] !== after.actions[item.index];
};

const isOtherPlace = (one: TRuleWhere, other: TRuleWhere): boolean =>
  one.is_everywhere !== other.is_everywhere || one.project_ids.join() !== other.project_ids.join();

/** Opens the page at a part and puts the keyboard there. */
const showPart = (id: string) => {
  const element = document.getElementById(id);
  element?.scrollIntoView({ block: "start" });
  focusFirst(element);
};

/** Writes a rule: where, when, if and then, with the sentence next to it. */
export const RuleEditor = observer(function RuleEditor(props: Props) {
  const { workspaceSlug, rule, startContent, options, isFixing, onSaved, onReload, onDirtyChange } = props;
  // states
  const [content, setContent] = useState(startContent);
  const [missing, setMissing] = useState<TRuleMissing[]>(
    rule && (isFixing || rule.state === "paused") ? rule.missing : []
  );
  const [nameError, setNameError] = useState<string>();
  const [whereError, setWhereError] = useState<string>();
  const [saving, setSaving] = useState<"save" | "on">();
  const [asking, setAsking] = useState<"save" | "on">();
  const [isUndoing, setIsUndoing] = useState(false);
  const [removed, setRemoved] = useState<string[]>([]);
  const [conflict, setConflict] = useState<{ name?: string }>();
  const [recordId, setRecordId] = useState<string>();
  const [toShow, setToShow] = useState(rule && isFixing ? rule.missing[0] : undefined);
  // router
  const router = useAppRouter();
  // hooks
  const { t } = useTranslation();
  const { data: currentUser } = useUser();
  const refresh = useRefreshRules(workspaceSlug);
  const { copy, getStartText, isBusy } = useRuleActions(workspaceSlug);
  const { isAdmin } = usePlaces(workspaceSlug);
  const things = useRuleThingsValue(workspaceSlug, rule?.names, getOnlyProject(content));
  const isDirty = !isSameContent(content, rule ?? startContent);
  const { setShowAlert } = useReloadConfirmations(true, t("automation_rules.builder.leave"));
  // derived values
  const offer = getOffer(content.trigger, options);
  const about = getAbout(content.trigger, options);
  const isOwner = !rule || rule.owner?.id === currentUser?.id;
  const { writer } = things;

  useEffect(() => {
    setShowAlert(isDirty);
    onDirtyChange(isDirty);
    // The page passes a new function every time, and only a change of `isDirty` matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDirty]);

  // The part has to be on the page before it can be shown
  useEffect(() => {
    if (!toShow) return;
    const index = toShow.part === "then" ? toShow.index : undefined;
    showPart(getPartId(toShow.part, index));
    setToShow(undefined);
  }, [toShow]);

  const change = (next: TRuleContent, fits = true) => {
    if (fits) {
      setMissing((current) => current.filter((item) => !isTouched(item, content, next)));
      setContent(next);
      return;
    }
    const cleaned = clearWhatNoLongerFits(next, content, options);
    const { conditions, actions, people, changes } = cleaned.removed;
    // Written down now: states and labels of the project it was for have no names here afterwards
    const texts = [
      ...conditions.map((condition) => writer.condition(condition, about)),
      ...actions.map(writer.action),
      ...people.map(writer.person),
      ...changes.flatMap(writer.changes),
    ];
    setRemoved([...new Set(texts)]);
    // Another kind of record, or one the rule doesn't work for anymore
    if (getAbout(next.trigger, options) !== about || isOtherPlace(next, content)) setRecordId(undefined);
    if (hasPlace(next)) setWhereError(undefined);
    setMissing((current) => current.filter((item) => !isTouched(item, content, cleaned.content)));
    setContent(cleaned.content);
  };

  const save = async (kind: "save" | "on") => {
    setAsking(undefined);
    setSaving(kind);
    const sent = { ...content, name: content.name.trim() };
    const state = kind === "on" ? { state: "on" as const } : {};
    try {
      const saved = rule
        ? await rulesService.update(workspaceSlug, rule.id, { ...sent, ...state, version: rule.version })
        : await rulesService.create(workspaceSlug, { ...sent, ...state });
      setToast({
        type: "success",
        title: t(`automation_rules.toast.${kind === "on" ? "on" : "saved"}`),
        message: kind === "on" ? getStartText(saved) : undefined,
      });
      setContent(getContent(saved));
      setMissing([]);
      setRemoved([]);
      setConflict(undefined);
      setShowAlert(false);
      void refresh();
      onSaved(saved);
    } catch (error) {
      if (!(error instanceof RuleError)) {
        showErrorToast(t("automation_rules.toast.not_saved"), error, t("client_portal.common.try_again"));
        return;
      }
      if (error.status === CONFLICT_STATUS) {
        setConflict({ name: error.changed_by });
        return;
      }
      if (error.missing) {
        setToast({
          type: "error",
          title: t("automation_rules.toast.not_saved"),
          message: t("automation_rules.builder.missing_description"),
        });
        setMissing(error.missing);
        setToShow(error.missing[0]);
        return;
      }
      showErrorToast(t("automation_rules.toast.not_saved"), error, t("client_portal.common.try_again"));
      if (error.part) setToShow({ part: error.part, index: error.index ?? null, code: "" });
    } finally {
      setSaving(undefined);
    }
  };

  const handleSave = (kind: "save" | "on") => {
    if (!content.name.trim()) {
      setNameError(t("automation_rules.builder.name_required"));
      showPart(NAME_ID);
      return;
    }
    if (!isAdmin && !hasPlace(content)) {
      setWhereError(t("automation_rules.missing.project"));
      showPart(getPartId("where"));
      return;
    }
    if (!isOwner && rule && hasNewRule(content, rule)) setAsking(kind);
    else void save(kind);
  };

  const handleCopy = async () => {
    const saved = await copy(content);
    if (!saved) return;
    setShowAlert(false);
    router.push(getBuilderPath(workspaceSlug, saved.id));
  };

  const warnings = isDirty ? [] : (rule?.warnings ?? []);
  const generalWarnings = warnings
    .filter((warning) => warning.index === undefined)
    .map((warning) => describeWarning(t, warning))
    .filter((text): text is string => Boolean(text));

  const isOff = rule?.state !== "on";
  const saveLabel = t("automation_rules.action.save");

  const renderAside = (extra?: ReactNode) => (
    <aside
      aria-labelledby="rule-sentence-title"
      className="flex flex-col gap-3 rounded-lg border border-subtle bg-layer-1 p-4"
    >
      <h3 id="rule-sentence-title" className="text-body-sm-medium text-primary">
        {t("automation_rules.sentence.title")}
      </h3>
      <RuleSentence isDraft content={content} writer={writer} about={about} />
      {extra}
    </aside>
  );

  return (
    <RuleThingsProvider value={things}>
      <RuleEditorProvider
        value={{
          content,
          change,
          options,
          offer,
          about,
          missing,
          whereError,
          warnings,
          ruleId:
            rule &&
            !rule.missing.length &&
            content.trigger.key &&
            rule.trigger.key === content.trigger.key &&
            !isOtherPlace(rule, content)
              ? rule.id
              : undefined,
          recordId,
          setRecordId,
        }}
      >
        <ConfirmDialog
          variant="primary"
          isOpen={Boolean(asking)}
          title={t("automation_rules.builder.replace_owner_title")}
          content={t("automation_rules.take_over.description")}
          primaryButtonText={{ loading: saveLabel, default: saveLabel }}
          secondaryButtonText={t("automation_rules.action.cancel")}
          isSubmitting={false}
          handleClose={() => setAsking(undefined)}
          handleSubmit={() => (asking ? save(asking) : undefined)}
        />
        <ConfirmDialog
          variant="warning"
          isOpen={isUndoing}
          title={t("automation_rules.builder.undo_title")}
          content={t("automation_rules.builder.undo_description")}
          primaryButtonText={{
            loading: t("automation_rules.builder.undo"),
            default: t("automation_rules.builder.undo"),
          }}
          secondaryButtonText={t("automation_rules.action.cancel")}
          isSubmitting={false}
          handleClose={() => setIsUndoing(false)}
          handleSubmit={() => {
            setIsUndoing(false);
            setContent(rule ? getContent(rule) : startContent);
            setMissing([]);
            setRemoved([]);
            setRecordId(undefined);
            setNameError(undefined);
            setWhereError(undefined);
          }}
        />
        <div className="grid grid-cols-1 items-start gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
          {/* Pickers are 288px at least by themselves, more than there is in a row or on a phone */}
          <div className="@container flex min-w-0 flex-col gap-4 [&_.min-w-72]:min-w-0">
            {conflict && (
              <Banner
                placement="inline"
                variant="danger"
                title={
                  conflict.name
                    ? t("automation_rules.builder.conflict_title", { name: conflict.name })
                    : t("automation_rules.builder.conflict_someone")
                }
                description={t("automation_rules.builder.conflict_description")}
                actions={
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("automation_rules.builder.conflict_copy")}
                      loading={isBusy}
                      onClick={() => void handleCopy()}
                    />
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("automation_rules.builder.conflict_load")}
                      onClick={onReload}
                    />
                  </div>
                }
              />
            )}
            {Boolean(missing.length) && (
              <Banner
                placement="inline"
                variant="warning"
                title={t("automation_rules.builder.missing_title")}
                description={t("automation_rules.builder.missing_description")}
              />
            )}
            <div id={NAME_ID} className="scroll-mt-4">
              <InputField
                size="lg"
                orientation="vertical"
                label={t("automation_rules.builder.name")}
                placeholder={t("automation_rules.builder.name_placeholder")}
                maxLength={MAX_NAME}
                required
                value={content.name}
                onChange={({ target }) => {
                  setNameError(undefined);
                  setContent({ ...content, name: target.value });
                }}
                error={nameError}
              />
            </div>
            <WhereCard />
            <WhenCard />
            {Boolean(removed.length) && (
              <Banner
                placement="inline"
                variant="info"
                title={t("automation_rules.builder.removed_parts")}
                description={
                  <ul className="flex flex-col gap-1">
                    {removed.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                }
                actions={
                  <Button
                    variant="secondary"
                    size="md"
                    stretch="auto"
                    label={t("automation_rules.builder.removed_ok")}
                    onClick={() => setRemoved([])}
                  />
                }
              />
            )}
            <IfCard />
            <ThenCard />
          </div>
          <div className="order-first @4xl:sticky @4xl:top-4 @4xl:order-none">
            {renderAside(
              generalWarnings.map((text) => (
                <p key={text} className="text-body-xs-regular text-warning-primary">
                  {text}
                </p>
              ))
            )}
          </div>
        </div>
        {(isDirty || !rule) && (
          <div className="sticky bottom-0 z-10 mt-6 flex flex-col gap-3 rounded-lg border border-subtle bg-surface-1 p-3 shadow-raised-200 @2xl:flex-row @2xl:items-center @2xl:justify-between">
            <p role="status" className="text-body-xs-regular text-secondary">
              {t(`automation_rules.builder.${rule ? "not_saved" : "new_hint"}`)}
            </p>
            <div className="flex flex-wrap gap-2">
              {isDirty && rule && (
                <Button
                  variant="ghost"
                  size="lg"
                  stretch="auto"
                  label={t("automation_rules.builder.undo")}
                  onClick={() => setIsUndoing(true)}
                />
              )}
              {isOff && (
                <Button
                  variant="secondary"
                  size="lg"
                  stretch="auto"
                  label={t("automation_rules.builder.save_and_turn_on")}
                  loading={saving === "on"}
                  disabled={Boolean(saving)}
                  onClick={() => handleSave("on")}
                />
              )}
              <Button
                variant="primary"
                size="lg"
                stretch="auto"
                label={saveLabel}
                loading={saving === "save"}
                disabled={Boolean(saving)}
                onClick={() => handleSave("save")}
              />
            </div>
          </div>
        )}
      </RuleEditorProvider>
    </RuleThingsProvider>
  );
});
