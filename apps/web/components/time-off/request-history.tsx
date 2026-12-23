/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TActivityValue, TTimeOffPreset } from "@plane/types";
// components
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
// local imports
import { useAmount, useKindName } from "./helper";

const MINUTES = 60;

const PRESETS: TTimeOffPreset[] = ["holiday", "sick", "unpaid", "elsewhere"];

/** The four kinds from the start are saved with their preset, so everyone reads them in their own language. */
const getPreset = (value: object): TTimeOffPreset | "" =>
  "preset" in value ? (PRESETS.find((preset) => preset === value.preset) ?? "") : "";

/** Who asked, changed and answered. */
export function RequestHistory(props: { workspaceSlug: string; requestId: string }) {
  const { workspaceSlug, requestId } = props;
  // hooks
  const { t } = useTranslation();
  const getName = useKindName();
  const getAmount = useAmount();

  const formatValue = (field: string, value: TActivityValue): string | undefined => {
    if (typeof value === "boolean") return t(value ? "time.report.yes" : "time.report.no");
    if (field === "minutes" && typeof value === "number") return getAmount(value / MINUTES, "hours");
    if (field === "kind" && typeof value === "object" && value !== null && !Array.isArray(value)) {
      const preset = getPreset(value);
      return preset ? getName({ preset, name: "" }) : value.name;
    }
    return undefined;
  };

  return (
    <section className="flex flex-col gap-1 border-t border-subtle pt-4">
      <h3 className="text-body-sm-semibold text-primary">{t("record_activity.title")}</h3>
      <RecordActivityList
        workspaceSlug={workspaceSlug}
        recordType="time_off"
        recordId={requestId}
        fieldLabel={(field) => t(`time_off.fields.${field}`)}
        formatValue={formatValue}
        limit={10}
      />
    </section>
  );
}
