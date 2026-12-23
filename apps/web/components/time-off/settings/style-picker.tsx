/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeOffColor, TTimeOffIcon } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import { KIND_COLORS, KIND_ICONS } from "../helper";

const ICONS: TTimeOffIcon[] = [
  "globe",
  "callout",
  "calendar",
  "home",
  "gift",
  "moon",
  "book_closed",
  "briefs",
  "rocket",
  "star",
];
/** With the key of its name. */
const COLORS: [TTimeOffColor, string][] = [
  ["green", "client_portal.settings.colors.green"],
  ["blue", "client_portal.settings.colors.blue"],
  ["purple", "client_portal.settings.colors.purple"],
  ["pink", "client_portal.settings.colors.pink"],
  ["orange", "client_portal.settings.colors.orange"],
  ["yellow", "time_off.colors.yellow"],
  ["red", "client_portal.settings.colors.red"],
  ["gray", "time_off.colors.gray"],
];

const TILE =
  "flex size-9 cursor-pointer items-center justify-center rounded-md border border-transparent has-checked:border-accent-strong has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-strong has-focus-visible:outline-solid";

type Props = {
  icon: TTimeOffIcon;
  color: TTimeOffColor;
  onChange: (changes: { icon?: TTimeOffIcon; color?: TTimeOffColor }) => void;
};

/** The icon and color of a kind. */
export function StylePicker(props: Props) {
  const { icon, color, onChange } = props;
  // hooks
  const name = useId();
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-4">
      <fieldset>
        <legend className="mb-1.5 text-body-sm-medium text-primary">{t("client_portal.settings.color")}</legend>
        <div className="flex flex-wrap gap-1">
          {COLORS.map(([value, label]) => (
            <label key={value} className={TILE}>
              <input
                type="radio"
                className="sr-only"
                name={`${name}-color`}
                aria-label={t(label)}
                checked={value === color}
                onChange={() => onChange({ color: value })}
              />
              <span className={cn("size-6 rounded-full border border-current/40", KIND_COLORS[value])} />
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-body-sm-medium text-primary">{t("time_off.kinds.icon")}</legend>
        <div className="flex flex-wrap gap-1">
          {ICONS.map((value) => {
            const Icon = KIND_ICONS[value];
            return (
              <label key={value} className={cn(TILE, value === icon && KIND_COLORS[color])}>
                <input
                  type="radio"
                  className="sr-only"
                  name={`${name}-icon`}
                  aria-label={t(`time_off.icons.${value}`)}
                  checked={value === icon}
                  onChange={() => onChange({ icon: value })}
                />
                <Icon className="size-4" />
              </label>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
