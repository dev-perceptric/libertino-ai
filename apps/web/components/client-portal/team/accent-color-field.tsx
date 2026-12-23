/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId } from "react";
// plane imports
import { TickOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";

/** White text stays easy to read on every one of these. */
export const SWATCHES = [
  { key: "blue", value: "#1d4ed8" },
  { key: "purple", value: "#6d28d9" },
  { key: "pink", value: "#be185d" },
  { key: "red", value: "#b91c1c" },
  { key: "orange", value: "#c2410c" },
  { key: "green", value: "#15803d" },
  { key: "teal", value: "#0f766e" },
  { key: "slate", value: "#334155" },
] as const;

/** An empty value is Libertino's own colour. */
const ACCENT_COLORS = [{ key: "default", value: "" }, ...SWATCHES] as const;

type DefaultChoice = { label: string; color: string };

type ColorFieldProps = {
  label: string;
  description?: string;
  colors: readonly (typeof ACCENT_COLORS)[number][];
  value: string;
  onChange: (value: string) => void;
  /** What an empty value stands for, when that isn't Libertino's own colour. */
  defaultChoice?: DefaultChoice;
};

export function ColorField(props: ColorFieldProps) {
  const { label, description, value, onChange, defaultChoice } = props;
  // plane hooks
  const { t } = useTranslation();
  const name = useId();
  // derived values
  const colors = props.colors.map(({ key, value: color }) => {
    const isDefault = !color;
    return {
      key,
      value: color,
      shown: (isDefault && defaultChoice?.color) || color,
      label: (isDefault && defaultChoice?.label) || t(`client_portal.settings.colors.${key}`),
      isSelected: value.toLowerCase() === color,
    };
  });

  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-body-sm-medium text-primary">{label}</legend>
      {description && <p className="text-caption-md-regular text-tertiary">{description}</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        {colors.map((color) => (
          <label
            key={color.key}
            title={color.label}
            className={cn(
              "relative flex size-8 cursor-pointer items-center justify-center rounded-md border border-subtle text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-strong",
              { "bg-accent-primary": !color.shown }
            )}
            style={color.shown ? { backgroundColor: color.shown } : undefined}
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              aria-label={color.label}
              checked={color.isSelected}
              onChange={() => onChange(color.value)}
            />
            {color.isSelected && <TickOutline className="size-4" />}
          </label>
        ))}
      </div>
      {/* The first choice can look like another one, so its name shows too */}
      {defaultChoice && (
        <p aria-hidden className="text-caption-md-regular text-secondary">
          {colors.find((color) => color.isSelected)?.label}
        </p>
      )}
    </fieldset>
  );
}

type AccentColorFieldProps = Pick<ColorFieldProps, "value" | "onChange" | "defaultChoice"> & {
  label?: string;
  description?: string;
};

export function AccentColorField(props: AccentColorFieldProps) {
  const { label, description, ...rest } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <ColorField
      label={label ?? t("client_portal.settings.color")}
      description={description ?? t("client_portal.settings.color_description")}
      colors={ACCENT_COLORS}
      {...rest}
    />
  );
}
