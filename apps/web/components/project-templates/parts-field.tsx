/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { useTranslation } from "@plane/i18n";
import type { TProjectPart, TProjectPartKey } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import { StepGroup } from "./step-fields";

/** These are about work items, so they can't go without them. */
const NEEDS_WORK_ITEMS: ReadonlySet<TProjectPartKey> = new Set(["sub_items", "relations", "repeating_work"]);

/** What's picked and there. Without the work items, what's about them stays behind too. */
export const getPickedParts = (
  parts: readonly TProjectPart[],
  left: ReadonlySet<TProjectPartKey>
): TProjectPartKey[] => {
  const picked = parts.filter(({ key, count }) => count && !left.has(key)).map(({ key }) => key);
  return picked.includes("work_items") ? picked : picked.filter((key) => !NEEDS_WORK_ITEMS.has(key));
};

type Props = {
  parts: readonly TProjectPart[];
  /** What stays behind. Everything else comes along. */
  left: ReadonlySet<TProjectPartKey>;
  onChange: (left: ReadonlySet<TProjectPartKey>) => void;
};

/** What a template or a copy takes along, with how many there are. */
export function PartsField(props: Props) {
  const { parts, left, onChange } = props;
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const picked = getPickedParts(parts, left);
  const hasWorkItems = picked.includes("work_items");

  const toggle = (key: TProjectPartKey, isPicked: boolean): void =>
    onChange(new Set(isPicked ? [...left].filter((row) => row !== key) : [...left, key]));

  return (
    <StepGroup className="grid gap-2 sm:grid-cols-2">
      {parts.map(({ key, count }) => {
        const isWaiting = Boolean(count) && !hasWorkItems && NEEDS_WORK_ITEMS.has(key);
        const isDisabled = !count || isWaiting;
        return (
          <label
            key={key}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-lg border border-subtle bg-layer-2 px-3 py-2 text-body-sm-medium",
              isDisabled ? "cursor-not-allowed text-tertiary" : "cursor-pointer text-primary hover:bg-layer-2-hover"
            )}
          >
            <Checkbox
              checked={picked.includes(key)}
              disabled={isDisabled}
              onCheckedChange={(checked) => toggle(key, checked)}
            />
            <span className="flex min-w-0 flex-1 flex-col">
              {t(`project_templates.parts.${key}`)}
              {isWaiting && (
                <span className="text-caption-md-regular text-tertiary">
                  {t("project_templates.parts.needs_work_items")}
                </span>
              )}
            </span>
            {/* There's one set of settings, so counting it says nothing */}
            {key !== "settings" && <span className="text-body-xs-regular text-tertiary tabular-nums">{count}</span>}
          </label>
        );
      })}
    </StepGroup>
  );
}
