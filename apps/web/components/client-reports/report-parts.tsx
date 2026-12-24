/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { useTranslation } from "@plane/i18n";
import type { TClientReport, TClientReportPartChoice } from "@plane/types";
// local imports
import { getHideKey } from "./helper";

type Props = {
  report: TClientReport;
  parts: TClientReportPartChoice[];
  /** What's left out, as "part:id" */
  hidden: ReadonlySet<string>;
  onChange: (parts: TClientReportPartChoice[]) => void;
};

/** Which parts of a draft the client gets, and how much is hidden in each. */
export function ReportParts({ report, parts, hidden, onChange }: Props) {
  // hooks
  const { t } = useTranslation();
  // derived values
  const { client_name: client, content } = report;

  const getAbout = (key: TClientReportPartChoice["key"]): string | undefined => {
    const part = content.parts.find((found) => found.key === key);
    if (!part) return t("client_reports.editor.part_empty");
    const rows: { id: string }[] = "budgets" in part ? part.budgets : part.items;
    const count = rows.filter(({ id }) => hidden.has(getHideKey(part, id))).length;
    return count ? t("client_reports.editor.hidden_count", { count }) : undefined;
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-body-sm-semibold text-primary">{t("client_reports.editor.parts")}</h2>
        <p className="text-caption-md-regular text-tertiary">{t("client_reports.editor.parts_about", { client })}</p>
      </div>
      <div className="-mx-2 flex flex-col gap-1">
        {parts.map(({ key, is_hidden: isHidden }) => (
          <SwitchField
            key={key}
            switchSize="sm"
            size="md"
            label={t(`client_reports.part.${key}`)}
            description={getAbout(key)}
            checked={!isHidden}
            onCheckedChange={(isShown) =>
              onChange(parts.map((part) => (part.key === key ? { key, is_hidden: !isShown } : part)))
            }
          />
        ))}
      </div>
    </section>
  );
}
