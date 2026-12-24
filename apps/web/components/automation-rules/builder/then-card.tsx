/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { AddOutline, ArrowDownOutline, ArrowUpOutline, DeleteOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TRuleAction, TRuleActionKind } from "@plane/types";
// local imports
import { getActionKinds, getNewAction, getWords, MAX_ACTIONS } from "../content";
import { focusFirst } from "../focus";
import { describeMissing, describeWarning, getPartId } from "../notes";
import { useRuleThings } from "../rule-things";
import { ActionFields } from "./action-fields";
import { useMissing, useRuleEditor } from "./editor-context";
import { PartCard, PartError } from "./part-card";
import { ActionPreview } from "./preview";

type StepProps = {
  action: TRuleAction;
  index: number;
  count: number;
  onChange: (action: TRuleAction) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
};

const Step = observer(function Step(props: StepProps) {
  const { action, index, count, onChange, onMove, onRemove } = props;
  // hooks
  const { t } = useTranslation();
  const { nameOf } = useRuleThings();
  const { content, offer, warnings } = useRuleEditor();
  const missing = useMissing("then", index);
  // derived values
  const id = getPartId("then", index);
  const errorOf = (code: string) => {
    const item = missing.find((one) => one.code === code);
    return item && describeMissing(t, item);
  };
  const notes = warnings
    .filter((warning) => warning.index === index)
    .map((warning) => ({
      key: `${warning.code}-${warning.user_id ?? warning.word ?? ""}`,
      text: describeWarning(t, warning, { name: warning.user_id && nameOf(warning.user_id), step: action.do }),
    }))
    .filter(({ text }) => text);

  return (
    <li
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex scroll-mt-4 flex-col gap-4 rounded-lg border border-subtle bg-layer-1 p-3 @md:p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 id={`${id}-title`} className="min-w-0 text-body-sm-medium text-primary">
          <span className="text-tertiary">{index + 1}. </span>
          {t(`automation_rules.do.${action.do}`)}
        </h4>
        <div className="flex shrink-0">
          {count > 1 && (
            <>
              <IconButton
                variant="ghost"
                size="lg"
                data-move={-1}
                aria-label={t("automation_rules.action.move_up")}
                icon={<Icon icon={ArrowUpOutline} />}
                disabled={!index}
                onClick={() => onMove(-1)}
              />
              <IconButton
                variant="ghost"
                size="lg"
                data-move={1}
                aria-label={t("automation_rules.action.move_down")}
                icon={<Icon icon={ArrowDownOutline} />}
                disabled={index === count - 1}
                onClick={() => onMove(1)}
              />
            </>
          )}
          <IconButton
            variant="ghost"
            size="lg"
            aria-label={t("automation_rules.action.remove")}
            icon={<Icon icon={DeleteOutline} />}
            onClick={onRemove}
          />
        </div>
      </div>
      {errorOf("action") && <PartError>{t("automation_rules.then_card.doesnt_fit")}</PartError>}
      <div data-fields className="flex flex-col gap-4">
        <ActionFields action={action} onChange={onChange} words={getWords(content, index, offer)} errorOf={errorOf} />
      </div>
      {notes.map(({ key, text }) => (
        <p key={key} className="text-body-xs-regular text-warning-primary">
          {text}
        </p>
      ))}
      <ActionPreview action={action} />
    </li>
  );
});

let lastId = 0;
const getNewId = () => {
  lastId += 1;
  return lastId;
};

const ADD_ID = "rule-then-add";

/** Where the keyboard goes once the steps changed: a button that moves, the fields of a new step, or what's left. */
type TFocus = { index: number; by?: number; isNew?: boolean };

const focusStep = ({ index, by, isNew }: TFocus) => {
  const step = document.getElementById(getPartId("then", index));
  // At the top or the bottom one of the two can't be used
  if (by) {
    focusFirst(step, [`[data-move="${by}"]`, `[data-move="${-by}"]`]);
    return;
  }
  const isDone = isNew && focusFirst(step?.querySelector("[data-fields]"));
  if (!isDone && !focusFirst(step)) focusFirst(document.getElementById(ADD_ID));
};

/** What the rule does, step by step. */
export const ThenCard = observer(function ThenCard() {
  // hooks
  const { t } = useTranslation();
  const { content, change, offer, options } = useRuleEditor();
  // states
  const [stepIds, setStepIds] = useState(() => content.actions.map(getNewId));
  const [toFocus, setToFocus] = useState<TFocus>();
  const [moved, setMoved] = useState("");
  const noActions = useMissing("then").find((item) => item.index === null);
  // derived values
  const { actions } = content;
  const kinds = getActionKinds(offer, options);
  const setActions = (next: TRuleAction[]) => change({ ...content, actions: next });

  // Steps have no id of their own, and moving one must take its fields and the keyboard along. When something else
  // changed how many there are, such as undoing, they start over
  if (stepIds.length !== actions.length) setStepIds(actions.map(getNewId));

  const steps = actions.map((action, index) => ({ id: stepIds[index], action }));

  useEffect(() => {
    if (!toFocus) return undefined;
    // After the menu it was picked from has given the keyboard back
    const timer = setTimeout(() => {
      focusStep(toFocus);
      setToFocus(undefined);
    });
    return () => clearTimeout(timer);
  }, [toFocus]);

  const add = (kind: TRuleActionKind) => {
    setActions([...actions, getNewAction(kind)]);
    setStepIds([...stepIds, getNewId()]);
    setToFocus({ index: actions.length, isNew: true });
  };

  const remove = (index: number) => {
    setActions(actions.filter((_, position) => position !== index));
    setStepIds(stepIds.filter((_, position) => position !== index));
    setToFocus({ index: Math.min(index, actions.length - 2) });
  };

  const move = (index: number, by: number) => {
    const moveIn = <TItem,>(items: TItem[]): TItem[] => {
      const others = items.filter((_, position) => position !== index);
      return [...others.slice(0, index + by), ...items.slice(index, index + 1), ...others.slice(index + by)];
    };
    setActions(moveIn(actions));
    setStepIds(moveIn(stepIds));
    setToFocus({ index: index + by, by });
    setMoved(
      t("automation_rules.then_card.moved", {
        step: t(`automation_rules.do.${actions[index]?.do}`),
        position: index + by + 1,
        total: actions.length,
      })
    );
  };

  return (
    <PartCard
      part="then"
      title={t("automation_rules.then_card.title")}
      description={t("automation_rules.then_card.description")}
    >
      {Boolean(actions.length) && (
        <ol className="flex flex-col gap-3">
          {steps.map(({ id, action }, index) => (
            <Step
              key={id}
              action={action}
              index={index}
              count={actions.length}
              onChange={(next) => setActions(actions.map((one, position) => (position === index ? next : one)))}
              onMove={(by) => move(index, by)}
              onRemove={() => remove(index)}
            />
          ))}
        </ol>
      )}
      <p role="status" className="sr-only">
        {moved}
      </p>
      {noActions && <PartError>{describeMissing(t, noActions)}</PartError>}
      {actions.length < MAX_ACTIONS ? (
        <div id={ADD_ID}>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={AddOutline} />}
                  label={t("automation_rules.then_card.add")}
                />
              }
            />
            <MenuContent side="bottom" align="start">
              {kinds.map((kind) => (
                <MenuItem key={kind} label={t(`automation_rules.do.${kind}`)} onClick={() => add(kind)} />
              ))}
            </MenuContent>
          </Menu>
        </div>
      ) : (
        <p className="text-body-xs-regular text-tertiary">{t("automation_rules.then_card.limit")}</p>
      )}
    </PartCard>
  );
});
