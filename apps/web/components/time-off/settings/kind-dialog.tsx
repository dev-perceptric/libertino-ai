/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffKindPayload, TTimeOffKindSettings } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { ChoiceField } from "../choice-field";
import { useDays, useKindName } from "../helper";
import { useReloadAll } from "../use-reload";
import { MonthDayField } from "./month-day-field";
import { toDays } from "./numbers";
import { StylePicker } from "./style-picker";

const timeOffService = new TimeOffService();

const DEFAULT_END = "03-31";

const NEW_KIND = {
  color: "purple",
  icon: "star",
  type: "away",
  unit: "days",
  is_paid: true,
  has_limit: false,
  needs_approval: true,
  is_private: false,
} as const;

type TErrors = { name?: string; perYear?: string; carry?: string; form?: string };

type Props = {
  workspaceSlug: string;
  /** The one to change. Without it, a new one is added. */
  kind: TTimeOffKindSettings | undefined;
  nextYear: string;
  onClose: () => void;
};

function KindForm(props: Props) {
  const { workspaceSlug, kind, nextYear, onClose } = props;
  // states
  const [name, setName] = useState(kind?.name ?? "");
  const [rules, setRules] = useState<
    Required<Omit<TTimeOffKindPayload, "name" | "per_year" | "carry_limit" | "carry_until" | "is_archived" | "from">>
  >(kind ?? NEW_KIND);
  const [perYear, setPerYear] = useState(kind?.per_year === null || !kind ? "" : String(kind.per_year));
  const [from, setFrom] = useState<"this_year" | "next_year">("this_year");
  const [carry, setCarry] = useState(String(kind?.carry_limit ?? 0));
  const [ends, setEnds] = useState(kind ? kind.carry_until !== "" : true);
  const [carryUntil, setCarryUntil] = useState(kind?.carry_until || DEFAULT_END);
  const [errors, setErrors] = useState<TErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const reload = useReloadAll(workspaceSlug);
  const getName = useKindName();
  const { formatDay } = useDays();
  const { t } = useTranslation();
  // derived values
  const isRemote = rules.type === "remote";
  const hasLimit = rules.has_limit && !isRemote;
  const days = toDays(perYear);
  const carried = toDays(carry);
  const asksFromWhen = Boolean(kind?.has_limit) && hasLimit && days !== undefined && days !== kind?.per_year;
  const unitLabel = t(rules.unit === "hours" ? "time_off.kinds.hours_per_year" : "time_off.kinds.days_per_year");

  const change = (changes: Partial<typeof rules>) => setRules((current) => ({ ...current, ...changes }));

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { elements } = e.currentTarget;
    const found: TErrors = {
      name: name.trim() || kind?.preset ? undefined : t("time_off.kinds.name_required"),
      perYear: hasLimit && days === undefined ? t("time_off.kinds.number_required") : undefined,
      carry: hasLimit && carried === undefined ? t("time_off.kinds.number_required") : undefined,
    };
    setErrors(found);
    const wrong = (found.name && "name") || (found.perYear && "per_year") || (found.carry && "carry_limit");
    if (wrong) {
      const field = elements.namedItem(wrong);
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    setIsSaving(true);
    try {
      const data: TTimeOffKindPayload = {
        color: rules.color,
        icon: rules.icon,
        type: rules.type,
        unit: rules.unit,
        is_paid: rules.is_paid,
        needs_approval: rules.needs_approval,
        is_private: rules.is_private,
        name: name.trim(),
        has_limit: hasLimit,
        ...(hasLimit ? { per_year: days, carry_limit: carried, carry_until: ends ? carryUntil : "" } : {}),
        ...(asksFromWhen ? { from } : {}),
      };
      const saved = kind
        ? await timeOffService.updateKind(workspaceSlug, kind.id, data)
        : await timeOffService.addKind(workspaceSlug, data);
      setToast({ type: "success", title: t("time_off.saved"), message: getName(saved) });
      await reload();
      onClose();
    } catch (error) {
      setErrors({ form: getErrorMessage(error, t("client_portal.common.try_again")) });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{kind ? getName(kind) : t("time_off.kinds.add")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5 pb-1">
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              maxLength={80}
              label={t("time_off.kinds.name")}
              placeholder={kind?.preset ? getName({ preset: kind.preset, name: "" }) : undefined}
              value={name}
              error={errors.name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors({ ...errors, name: undefined });
              }}
            />
            <StylePicker icon={rules.icon} color={rules.color} onChange={change} />
            {kind?.is_used ? (
              <p className="text-body-xs-regular text-tertiary">{t("time_off.kinds.in_use")}</p>
            ) : (
              <>
                <ChoiceField
                  label={t("time_off.kinds.type")}
                  value={rules.type}
                  onChange={(type) => change({ type })}
                  options={[
                    { value: "away", label: t("time_off.kinds.away") },
                    { value: "remote", label: t("time_off.kinds.remote") },
                  ]}
                />
                <ChoiceField
                  label={t("time_off.kinds.unit")}
                  value={rules.unit}
                  onChange={(unit) => change({ unit })}
                  options={[
                    { value: "days", label: t("time_off.kinds.in_days") },
                    { value: "hours", label: t("time_off.kinds.in_hours") },
                  ]}
                />
              </>
            )}
            <div className="flex flex-col gap-4">
              <SwitchField
                size="lg"
                switchSize="sm"
                label={t("time_off.kinds.asks")}
                description={t("time_off.kinds.asks_hint")}
                checked={rules.needs_approval}
                onCheckedChange={(needs_approval) => change({ needs_approval })}
              />
              {isRemote ? (
                <SwitchField
                  size="lg"
                  switchSize="sm"
                  label={t("time_off.kinds.shows_where")}
                  checked={!rules.is_private}
                  onCheckedChange={(shows) => change({ is_private: !shows })}
                />
              ) : (
                <>
                  <SwitchField
                    size="lg"
                    switchSize="sm"
                    label={t("time_off.kinds.paid")}
                    checked={rules.is_paid}
                    onCheckedChange={(is_paid) => change({ is_paid })}
                  />
                  <SwitchField
                    size="lg"
                    switchSize="sm"
                    label={t("time_off.kinds.has_limit")}
                    description={t("time_off.kinds.has_limit_hint")}
                    checked={rules.has_limit}
                    onCheckedChange={(has_limit) => change({ has_limit })}
                  />
                </>
              )}
            </div>
            {hasLimit && (
              <div className="flex flex-col gap-4 border-s border-subtle ps-4">
                <div className="sm:max-w-56">
                  <InputField
                    size="lg"
                    orientation="vertical"
                    name="per_year"
                    inputMode="decimal"
                    autoComplete="off"
                    label={unitLabel}
                    value={perYear}
                    error={errors.perYear}
                    onChange={(e) => {
                      setPerYear(e.target.value);
                      setErrors({ ...errors, perYear: undefined });
                    }}
                  />
                </div>
                {asksFromWhen && (
                  <ChoiceField
                    label={t("time_off.kinds.from_when")}
                    value={from}
                    onChange={setFrom}
                    options={[
                      { value: "this_year", label: t("time_off.kinds.from_this_year") },
                      { value: "next_year", label: t("time_off.kinds.from_next_year", { day: formatDay(nextYear) }) },
                    ]}
                  />
                )}
                <div className="sm:max-w-56">
                  <InputField
                    size="lg"
                    orientation="vertical"
                    name="carry_limit"
                    inputMode="decimal"
                    autoComplete="off"
                    label={t("time_off.kinds.carry")}
                    value={carry}
                    error={errors.carry}
                    onChange={(e) => {
                      setCarry(e.target.value);
                      setErrors({ ...errors, carry: undefined });
                    }}
                  />
                </div>
                {Boolean(carried) && (
                  <>
                    <CheckboxField
                      size="lg"
                      label={t("time_off.kinds.carry_ends")}
                      checked={ends}
                      onCheckedChange={setEnds}
                    />
                    {ends && (
                      <div className="sm:max-w-80">
                        <MonthDayField
                          label={t("time_off.kinds.carry_until")}
                          value={carryUntil}
                          onChange={setCarryUntil}
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
            {errors.form && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {errors.form}
              </p>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          stretch="auto"
          label={kind ? t("client_portal.common.save") : t("time_off.kinds.add")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
}

/** Adds a kind of time off, or changes its name and rules. Only shows the rules that fit. */
export function KindDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <KindForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
