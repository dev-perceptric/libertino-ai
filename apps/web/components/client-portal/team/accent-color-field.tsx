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

type ColorFieldProps = {
  label: string;
  description?: string;
  colors: readonly (typeof ACCENT_COLORS)[number][];
  value: string;
  onChange: (value: string) => void;
};

export function ColorField(props: ColorFieldProps) {
  const { label, description, colors, value, onChange } = props;
  // plane hooks
  const { t } = useTranslation();
  const name = useId();

  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-body-sm-medium text-primary">{label}</legend>
      {description && <p className="text-caption-md-regular text-tertiary">{description}</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        {colors.map((color) => {
          const isSelected = value.toLowerCase() === color.value;
          return (
            <label
              key={color.key}
              title={t(`client_portal.settings.colors.${color.key}`)}
              className={cn(
                "relative flex size-8 cursor-pointer items-center justify-center rounded-md border border-subtle text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-strong",
                { "bg-accent-primary": !color.value }
              )}
              style={color.value ? { backgroundColor: color.value } : undefined}
            >
              <input
                type="radio"
                name={name}
                className="sr-only"
                aria-label={t(`client_portal.settings.colors.${color.key}`)}
                checked={isSelected}
                onChange={() => onChange(color.value)}
              />
              {isSelected && <TickOutline className="size-4" />}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function AccentColorField(props: { value: string; onChange: (value: string) => void }) {
  // plane hooks
  const { t } = useTranslation();

  return (
    <ColorField
      label={t("client_portal.settings.color")}
      description={t("client_portal.settings.color_description")}
      colors={ACCENT_COLORS}
      {...props}
    />
  );
}
