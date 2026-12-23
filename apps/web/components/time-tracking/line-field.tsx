/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry } from "@plane/types";
// components
import { getBudgetLabel } from "@/components/budgets/helper";
// local imports
import { useDuration } from "./helper";
import type { TEntryChoices } from "./use-entry-place";
import { useLineHint } from "./used-up";

const NO_LINE = "none";

type TCurrent = Partial<Pick<TTimeEntry, "service_id" | "line_name" | "budget_name">>;

/**
 * The line hours are on while nobody picked another one. Hours that move to other work stay on their line while it
 * can take them, unless that work has a line of its own. The server does the same.
 */
export const getUsualLine = (
  { choices }: Pick<TEntryChoices, "choices">,
  current: TCurrent["service_id"],
  isMoved: boolean
): string | null => {
  if (current === undefined) return choices?.picked_id ?? null;
  if (!isMoved) return current;
  const stays = !choices?.line && choices?.lines.some(({ id }) => id === current);
  return stays ? current : (choices?.picked_id ?? null);
};

type Props = {
  place: TEntryChoices;
  /** The line the hours are on now. */
  current: TCurrent;
  /** They're moving to other work, so the line they're on may not fit anymore. */
  isMoved?: boolean;
  /** Undefined while nobody picked one. */
  value: string | null | undefined;
  onChange: (lineId: string | null) => void;
};

/** The budget line hours go on. Nothing without lines to choose from. */
export function LineField(props: Props) {
  const { place, current, isMoved = false, value, onChange } = props;
  const { choices, hasTwoClients } = place;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getLineHint = useLineHint();
  // derived values
  const lines = choices?.lines ?? [];
  const isGone = current.service_id && !lines.some(({ id }) => id === current.service_id);
  const options = [
    { value: NO_LINE, label: t("budgets.entry.none") },
    ...lines.map((line) => {
      const { id, name, left_minutes } = line;
      const budget = hasTwoClients && line.client_name ? line.client_name : getBudgetLabel(line, lines);
      return {
        value: id,
        label: name,
        description:
          left_minutes === null
            ? budget
            : t(left_minutes < 0 ? "budgets.entry.option_over" : "budgets.entry.option", {
                budget,
                hours: formatDuration(Math.abs(left_minutes)),
              }),
      };
    }),
    // It's on a line that takes no new time, such as one of a finished budget
    ...(!isMoved && isGone && current.service_id && current.line_name
      ? [{ value: current.service_id, label: current.line_name, description: current.budget_name ?? "" }]
      : []),
  ];
  const shown = (value === undefined ? getUsualLine(place, current.service_id, isMoved) : value) ?? NO_LINE;

  const shownLine = lines.find(({ id }) => id === shown);
  // Its own time is part of what's used, so it can't be in its own way
  const isInItsOwnWay = shownLine?.id === current.service_id && (shownLine?.left_minutes ?? 0) <= 0;
  const lineHint = shownLine && !isInItsOwnWay ? getLineHint(shownLine) : undefined;

  if (options.length < 2) return null;
  return (
    <SelectField
      size="lg"
      label={t("budgets.entry.line")}
      options={options}
      value={shown}
      hint={
        lines.length > 0 && shown === NO_LINE
          ? t(hasTwoClients ? "time_weeks.work.two_clients" : "budgets.entry.pick_hint")
          : lineHint
      }
      onValueChange={(picked) => onChange(!picked || picked === NO_LINE ? null : picked)}
    />
  );
}
