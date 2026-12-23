/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { useTranslation } from "@plane/i18n";
import type { TReportSharing } from "@plane/types";
// local imports
import { PeopleField } from "./people-field";

const SHARINGS: TReportSharing[] = ["private", "people", "team"];

type Props = {
  workspaceSlug: string;
  sharing: TReportSharing;
  people: string[];
  /** Whose report it is, when an admin looks at someone else's */
  ownerName?: string;
  error?: string;
  onChange: (change: { sharing?: TReportSharing; people?: string[] }) => void;
};

/** Who can open a report. */
export function ShareField(props: Props) {
  const { workspaceSlug, sharing, people, ownerName, error, onChange } = props;
  const { t } = useTranslation();

  const getKey = (value: TReportSharing) => (value === "private" && ownerName ? "private_other" : value);

  return (
    <div className="flex flex-col gap-4">
      <RadioGroupField
        size="lg"
        density="comfortable"
        name="sharing"
        label={t("reports.share.who")}
        value={sharing}
        onValueChange={(value) => onChange({ sharing: value as TReportSharing })}
        hint={t("reports.share.own_numbers")}
      >
        {SHARINGS.map((value) => (
          <RadioGroupFieldOption
            key={value}
            value={value}
            label={t(`reports.share.${getKey(value)}`, { name: ownerName })}
            description={t(`reports.share.${getKey(value)}_description`, { name: ownerName })}
          />
        ))}
      </RadioGroupField>
      {sharing === "people" && (
        <PeopleField
          workspaceSlug={workspaceSlug}
          label={t("reports.share.pick")}
          placeholder={t("reports.share.pick_placeholder")}
          error={error}
          value={people}
          onChange={(value) => onChange({ people: value })}
        />
      )}
    </div>
  );
}
