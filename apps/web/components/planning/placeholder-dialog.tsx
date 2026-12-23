/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Dialog, DialogContent } from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPlanPlaceholder } from "@plane/types";
import { cn } from "@plane/utils";
// services
import { PlanningService } from "@/services/planning.service";
// local imports
import { PlanForm } from "./hand-over-dialog";
import { MINUTES_IN_HOUR, PLACEHOLDER_COLORS } from "./helper";
import type { TPlanChange } from "./use-plan-change";

const planningService = new PlanningService();

const MOST_HOURS = 168;
const NAME_LENGTH = 100;

type Props = {
  workspaceSlug: string;
  /** Without one, it's new. */
  placeholder: TPlanPlaceholder | null;
  changes: TPlanChange;
  onClose: () => void;
};

const toNumber = (hours: string) => Number(hours.trim().replace(",", "."));

function PlaceholderForm(props: Props) {
  const { workspaceSlug, placeholder, changes, onClose } = props;
  // states
  const [name, setName] = useState(placeholder?.name ?? "");
  const [role, setRole] = useState(placeholder?.role ?? "");
  const [color, setColor] = useState<string>(placeholder?.color ?? PLACEHOLDER_COLORS[0]);
  const [hours, setHours] = useState(
    placeholder?.minutes_per_week ? String(placeholder.minutes_per_week / MINUTES_IN_HOUR) : ""
  );
  const [errors, setErrors] = useState<{ name?: string; hours?: string }>({});
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async () => {
    const perWeek = hours.trim() ? toNumber(hours) : null;
    const isWrong = perWeek !== null && !(perWeek >= 1 && perWeek <= MOST_HOURS);
    const missing = {
      ...(!name.trim() && { name: t("planning.placeholder.name_required") }),
      ...(isWrong && { hours: t("planning.placeholder.per_week_wrong") }),
    };
    setErrors(missing);
    if (Object.keys(missing).length) return false;
    const data = {
      name: name.trim(),
      role: role.trim(),
      color,
      minutes_per_week: perWeek === null ? null : Math.round(perWeek * MINUTES_IN_HOUR),
    };
    try {
      if (placeholder) await planningService.updatePlaceholder(workspaceSlug, placeholder.id, data);
      else await planningService.addPlaceholder(workspaceSlug, data);
      // Its hours per day come from the server
      await changes.reload();
      setToast({
        type: "success",
        title: t(placeholder ? "planning.placeholder.saved" : "planning.placeholder.added"),
      });
      return true;
    } catch (error) {
      changes.fail(error);
      return false;
    }
  };

  return (
    <PlanForm
      title={t(placeholder ? "planning.placeholder.edit" : "planning.placeholder.add")}
      about={t("planning.placeholder.about")}
      action={t("client_portal.common.save")}
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <InputField
        size="lg"
        orientation="vertical"
        name="name"
        autoComplete="off"
        label={t("planning.placeholder.name")}
        placeholder={t("planning.placeholder.name_example")}
        maxLength={NAME_LENGTH}
        value={name}
        error={errors.name}
        onChange={(event) => {
          setName(event.target.value);
          setErrors({});
        }}
      />
      <InputField
        size="lg"
        orientation="vertical"
        name="role"
        autoComplete="off"
        label={t("planning.placeholder.role")}
        maxLength={NAME_LENGTH}
        value={role}
        onChange={(event) => setRole(event.target.value)}
      />
      <InputField
        size="lg"
        orientation="vertical"
        name="hours"
        inputMode="decimal"
        autoComplete="off"
        label={t("planning.placeholder.per_week")}
        hint={t("planning.placeholder.per_week_about")}
        value={hours}
        error={errors.hours}
        onChange={(event) => {
          setHours(event.target.value);
          setErrors({});
        }}
      />
      <fieldset>
        <legend className="mb-1.5 text-body-sm-medium text-primary">{t("planning.placeholder.color")}</legend>
        <div className="flex flex-wrap gap-2">
          {PLACEHOLDER_COLORS.map((option, place) => (
            <label
              key={option}
              className={cn(
                "flex size-8 cursor-pointer items-center justify-center rounded-full border-2 border-transparent has-focus-visible:ring-2 has-focus-visible:ring-accent-strong",
                color === option && "border-strong"
              )}
            >
              <input
                type="radio"
                name="color"
                className="sr-only"
                aria-label={`${t("planning.placeholder.color")} ${place + 1}`}
                checked={color === option}
                onChange={() => setColor(option)}
              />
              <span aria-hidden="true" className="size-5 rounded-full" style={{ backgroundColor: option }} />
            </label>
          ))}
        </div>
      </fieldset>
    </PlanForm>
  );
}

/** Work can be planned before it's known who does it. */
export function PlaceholderDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && form.onClose()}>
      <DialogContent size="xs">
        <PlaceholderForm {...form} />
      </DialogContent>
    </Dialog>
  );
}
