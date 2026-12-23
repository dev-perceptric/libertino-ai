/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TAutomationRuleDetail, TRuleVersion } from "@plane/types";
// local imports
import { useRuleThings } from "./rule-things";
import { useMoment } from "./use-moment";

const FIRST_VERSION = 1;
/** What a rule says, in the order it reads. The rest of `changed` is about switching it. */
const PARTS = ["name", "where", "when", "if", "then"];
const SWITCHED: Record<string, string> = { on: "turned_on", off: "turned_off", owner: "took_over" };

/** Who changed the rule and which parts. */
export function HistoryTab({ rule }: { rule: TAutomationRuleDetail }) {
  // hooks
  const { t } = useTranslation();
  const { writer } = useRuleThings();
  const formatMoment = useMoment();

  const describe = ({ number, changed, made_by }: TRuleVersion): string[] => {
    if (!made_by && changed.includes("off")) return [t("automation_rules.history.paused")];
    const name = made_by?.name ?? t("automation_rules.history.someone");
    const parts = PARTS.filter((part) => changed.includes(part)).map((part) =>
      t(`automation_rules.history.part.${part}`)
    );
    return [
      ...(number === FIRST_VERSION ? [t("automation_rules.history.made", { name })] : []),
      ...(number !== FIRST_VERSION && parts.length
        ? [t("automation_rules.history.changed", { name, parts: writer.list(parts) })]
        : []),
      ...changed
        .filter((part) => SWITCHED[part])
        .map((part) => t(`automation_rules.history.${SWITCHED[part]}`, { name })),
    ];
  };

  return (
    <ol className="flex flex-col rounded-lg border border-subtle bg-surface-1">
      {rule.versions.map((version) => (
        <li
          key={version.number}
          className="flex flex-col justify-between gap-1 border-b border-subtle px-4 py-3 last:border-b-0 @md:flex-row @md:gap-4"
        >
          <div className="flex min-w-0 flex-col gap-1 text-body-xs-regular break-words text-primary">
            {describe(version).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <time dateTime={version.created_at} className="shrink-0 text-caption-md-regular text-tertiary">
            {formatMoment(version.created_at)}
          </time>
        </li>
      ))}
    </ol>
  );
}
