/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TRuleEach, TRuleTrigger, TRuleTriggerOption } from "@plane/types";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";
// hooks
import useDebounce from "@/hooks/use-debounce";
// services
import { AutomationRulesService } from "@/services/automation-rules.service";
// local imports
import { ClockFields, DEFAULT_CLOCK } from "../clock-fields";
import {
  CLOCK,
  countConditions,
  getNoConditions,
  hasPlace,
  isClock,
  isGroup,
  needsValue,
  TRIGGER_NUMBER_KEYS,
  TRIGGER_NUMBERS,
} from "../content";
import { describeMissing } from "../notes";
import { useRuleThings } from "../rule-things";
import { ConditionsEditor } from "./conditions-editor";
import { useMissing, useRuleEditor } from "./editor-context";
import { PartCard, PartError } from "./part-card";

const rulesService = new AutomationRulesService();

const COUNT_DELAY_MS = 600;
const ONCE = "once";
/** Rules see what their owner sees, and someone else can make a project without them. */
const PROJECT_CREATED = "project.created";
const ANY_FIELD = "any";
const MARGIN = "margin";
/** These are said at their own field. The rest goes under the whole card. */
const CODES_WITH_FIELD = new Set<string>([...TRIGGER_NUMBER_KEYS, "trigger", "list_filter"]);

/** How many records the list has right now. */
const ListCount = observer(function ListCount({ each }: { each: TRuleEach }) {
  // hooks
  const { t, currentLocale } = useTranslation();
  const { workspaceSlug } = useRuleThings();
  const { content } = useRuleEditor();
  // derived values
  const comparisons = each.conditions.items.flatMap((item) => (isGroup(item) ? item.items : [item]));
  const isReady =
    hasPlace(content) &&
    Boolean(comparisons.length) &&
    comparisons.every(
      ({ field, op, value }) =>
        field && op && (!needsValue(op) || (Array.isArray(value) ? value.length : value !== null))
    );
  const question = JSON.stringify({
    about: each.about,
    conditions: each.conditions,
    is_everywhere: content.is_everywhere,
    project_ids: content.project_ids,
  });
  const asked = useDebounce(question, COUNT_DELAY_MS);
  const { data, error } = useSWR(
    isReady && asked === question ? `AUTOMATION_RULE_MATCHES_${workspaceSlug}_${asked}` : null,
    () =>
      rulesService.matches(workspaceSlug, {
        about: each.about,
        conditions: each.conditions,
        is_everywhere: content.is_everywhere,
        project_ids: content.project_ids,
      }),
    { keepPreviousData: false, shouldRetryOnError: false }
  );

  const getText = () => {
    if (!isReady) return "";
    if (error) return t("automation_rules.when_card.count_failed");
    if (!data) return t("automation_rules.when_card.counting");
    const total = t("automation_rules.when_card.matches", { total: data.total });
    if (!data.first.length) return total;
    const names = new Intl.ListFormat(getIntlLocale(currentLocale)).format(data.first);
    return `${total}: ${names}${data.total > data.first.length ? "…" : ""}`;
  };

  return (
    <div role="status" className="text-body-xs-regular text-secondary">
      <p className="break-words">{getText()}</p>
      {data && data.total > data.limit && (
        <p className="text-warning-primary">{t("automation_rules.when_card.matches_limit", { limit: data.limit })}</p>
      )}
    </div>
  );
});

/** What starts the rule: something that happens, something that waits, or the clock. */
export const WhenCard = observer(function WhenCard() {
  // hooks
  const { t } = useTranslation();
  const { writer } = useRuleThings();
  const { content, change, options } = useRuleEditor();
  const missing = useMissing("when");
  // derived values
  const { trigger } = content;
  const option = options.triggers.find(({ key }) => key === trigger.key);
  const setTrigger = (next: TRuleTrigger, fits = true) => change({ ...content, trigger: next }, fits);
  const errorOf = (code: string) => {
    const item = missing.find((one) => one.code === code && !one.path);
    return item && describeMissing(t, item);
  };
  const otherErrors = missing.filter((item) => !item.path && !CODES_WITH_FIELD.has(item.code));

  const abouts = [...new Set(options.triggers.map((start) => start.about ?? CLOCK))];
  const starts = abouts.map((about) => ({
    key: about,
    label: t(`automation_rules.groups.${about}`),
    options: options.triggers
      .filter((start) => (start.about ?? CLOCK) === about)
      .map(({ key }) => ({ value: key, label: t(`automation_rules.when.${key}`) })),
  }));

  const numbersOf = ({ needs }: TRuleTriggerOption) => TRIGGER_NUMBER_KEYS.filter((name) => needs.includes(name));

  const pickTrigger = (key: string | null) => {
    const picked = options.triggers.find((start) => start.key === key);
    if (!picked || picked.key === trigger.key) return;
    setTrigger(
      {
        key: picked.key,
        ...Object.fromEntries(numbersOf(picked).map((name) => [name, trigger[name] ?? TRIGGER_NUMBERS[name].first])),
        ...(picked.key === CLOCK ? { clock: DEFAULT_CLOCK } : {}),
        ...(picked.has_bulk ? { include_bulk: trigger.include_bulk ?? false } : {}),
      },
      false
    );
  };

  const pickList = (about: string | null) => {
    const { each: _each, ...rest } = trigger;
    if (!about || about === ONCE) setTrigger(rest, false);
    else if (about !== trigger.each?.about)
      setTrigger({ ...rest, each: { about, conditions: getNoConditions(), as: "each" } }, false);
  };

  return (
    <PartCard
      part="when"
      title={t("automation_rules.when_card.title")}
      description={t("automation_rules.when_card.description")}
    >
      <SelectField
        size="lg"
        label={t("automation_rules.when_card.label")}
        placeholder={t("automation_rules.when_card.placeholder")}
        options={starts}
        value={option?.key ?? null}
        onValueChange={pickTrigger}
        error={errorOf("trigger")}
      />
      {trigger.key === PROJECT_CREATED && (
        <p className="text-body-xs-regular text-tertiary">{t("automation_rules.when_card.project_created_note")}</p>
      )}
      {option &&
        numbersOf(option).map((name) => {
          const { min, max } = TRIGGER_NUMBERS[name];
          return (
            <InputField
              key={name}
              size="lg"
              orientation="vertical"
              type="number"
              // Number keyboards on phones have no minus
              inputMode={min < 0 ? undefined : "numeric"}
              min={min}
              max={max}
              label={t(`automation_rules.when_card.${name}`)}
              hint={name === MARGIN ? t("automation_rules.when_card.margin_note") : undefined}
              value={trigger[name] ?? ""}
              onChange={({ target }) => {
                const number = Math.round(Number(target.value));
                const isNumber = target.value !== "" && number >= min;
                setTrigger({ ...trigger, [name]: isNumber ? Math.min(number, max) : null });
              }}
              error={errorOf(name)}
            />
          );
        })}
      {Boolean(option?.watches.length) && (
        <SelectField
          size="lg"
          label={t("automation_rules.when_card.field")}
          options={[
            { value: ANY_FIELD, label: t("automation_rules.when_card.any_field") },
            ...(option?.watches ?? []).map((field) => ({ value: field, label: writer.field(field) })),
          ]}
          value={trigger.field ?? ANY_FIELD}
          onValueChange={(field) => setTrigger({ ...trigger, field: field === ANY_FIELD ? null : field })}
        />
      )}
      {isClock(trigger) && (
        <>
          <ClockFields value={trigger.clock ?? DEFAULT_CLOCK} onChange={(clock) => setTrigger({ ...trigger, clock })} />
          <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            <SelectField
              size="lg"
              label={t("automation_rules.when_card.for_label")}
              options={[
                { value: ONCE, label: t("automation_rules.when_card.once") },
                "separator",
                ...options.lists.map(({ about }) => ({ value: about, label: t(`automation_rules.each.${about}`) })),
              ]}
              value={trigger.each?.about ?? ONCE}
              onValueChange={pickList}
            />
            {trigger.each && (
              <SelectField
                size="lg"
                label={t("automation_rules.when_card.as_label")}
                options={[
                  { value: "each", label: t("automation_rules.when_card.as_each") },
                  { value: "list", label: t("automation_rules.when_card.as_list") },
                ]}
                value={trigger.each.as}
                onValueChange={(as) =>
                  trigger.each &&
                  setTrigger({ ...trigger, each: { ...trigger.each, as: as === "list" ? "list" : "each" } }, false)
                }
              />
            )}
          </div>
          {trigger.each && (
            <div className="flex flex-col gap-3">
              <div>
                <h4 className="text-body-sm-medium text-primary">{t("automation_rules.when_card.list_title")}</h4>
                {!countConditions(trigger.each.conditions) && !errorOf("list_filter") && (
                  <p className="text-body-xs-regular text-tertiary">{t("automation_rules.when_card.list_hint")}</p>
                )}
              </div>
              <ConditionsEditor
                part="when"
                group={trigger.each.conditions}
                fields={options.lists.find(({ about }) => about === trigger.each?.about)?.fields ?? []}
                about={trigger.each.about}
                addLabel={t("automation_rules.if_card.add_filter")}
                onChange={(conditions) =>
                  trigger.each && setTrigger({ ...trigger, each: { ...trigger.each, conditions } })
                }
              />
              {errorOf("list_filter") && <PartError>{errorOf("list_filter")}</PartError>}
              <ListCount each={trigger.each} />
            </div>
          )}
        </>
      )}
      {option?.has_bulk && (
        <CheckboxField
          size="lg"
          label={t("automation_rules.when_card.include_bulk")}
          checked={Boolean(trigger.include_bulk)}
          onCheckedChange={(include_bulk) => setTrigger({ ...trigger, include_bulk })}
        />
      )}
      {otherErrors.map((item) => (
        <PartError key={item.code}>{describeMissing(t, item)}</PartError>
      ))}
    </PartCard>
  );
});
