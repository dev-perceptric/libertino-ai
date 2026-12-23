/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { AddOutline, ArrowDownOutline, ArrowUpOutline, DeleteOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TRuleAction } from "@plane/types";
// local imports
import { ALL_ACTIONS, getNewAction, getWords, MAX_ACTIONS } from "../content";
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
      key: `${warning.code}-${warning.user_id ?? ""}`,
      text: describeWarning(t, warning, warning.user_id && nameOf(warning.user_id)),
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
                aria-label={t("automation_rules.action.move_up")}
                icon={<Icon icon={ArrowUpOutline} />}
                disabled={!index}
                onClick={() => onMove(-1)}
              />
              <IconButton
                variant="ghost"
                size="lg"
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
      <ActionFields action={action} onChange={onChange} words={getWords(content, index, offer)} errorOf={errorOf} />
      {notes.map(({ key, text }) => (
        <p key={key} className="text-body-xs-regular text-warning-primary">
          {text}
        </p>
      ))}
      <ActionPreview action={action} />
    </li>
  );
});

/** What the rule does, step by step. */
export const ThenCard = observer(function ThenCard() {
  // hooks
  const { t } = useTranslation();
  const { content, change, offer } = useRuleEditor();
  const noActions = useMissing("then").find((item) => item.index === null);
  // derived values
  const { actions } = content;
  const kinds = offer?.actions ?? ALL_ACTIONS;
  const setActions = (next: TRuleAction[]) => change({ ...content, actions: next });

  const move = (index: number, by: number) => {
    const others = actions.filter((_, position) => position !== index);
    const moved = actions[index];
    if (moved) setActions([...others.slice(0, index + by), moved, ...others.slice(index + by)]);
  };

  return (
    <PartCard
      part="then"
      title={t("automation_rules.then_card.title")}
      description={t("automation_rules.then_card.description")}
    >
      {Boolean(actions.length) && (
        <ol className="flex flex-col gap-3">
          {actions.map((action, index) => (
            <Step
              // A step has no id of its own, its place is what it is
              // eslint-disable-next-line react/no-array-index-key
              key={`${action.do}-${index}`}
              action={action}
              index={index}
              count={actions.length}
              onChange={(next) => setActions(actions.map((one, position) => (position === index ? next : one)))}
              onMove={(by) => move(index, by)}
              onRemove={() => setActions(actions.filter((_, position) => position !== index))}
            />
          ))}
        </ol>
      )}
      {noActions && <PartError>{describeMissing(t, noActions)}</PartError>}
      {actions.length < MAX_ACTIONS ? (
        <div>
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
                <MenuItem
                  key={kind}
                  label={t(`automation_rules.do.${kind}`)}
                  onClick={() => setActions([...actions, getNewAction(kind)])}
                />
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
