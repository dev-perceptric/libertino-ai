/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { EUserPermissions } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
// hooks
import { useMember } from "@/hooks/store/use-member";

type TPerson = { id: string; name: string };

type Props = {
  workspaceSlug: string;
  label: string;
  placeholder: string;
  hint?: ReactNode;
  error?: string;
  value: string[];
  onChange: (value: string[]) => void;
};

/** People on the team. Guests and clients never read reports, so they're not on the list. */
export const PeopleField = observer(function PeopleField(props: Props) {
  const { workspaceSlug, label, placeholder, hint, error, value, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const {
    workspace: { getWorkspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  // derived values
  const people = getWorkspaceMemberIds(workspaceSlug).flatMap<TPerson>((id) => {
    const details = getWorkspaceMemberDetails(id);
    const isOnTeam =
      details &&
      details.is_active !== false &&
      [EUserPermissions.ADMIN, EUserPermissions.MEMBER].includes(Number(details.role));
    if (!isOnTeam) return [];
    const { first_name, last_name, display_name } = details.member;
    return [{ id, name: [first_name, last_name].filter(Boolean).join(" ") || display_name }];
  });

  return (
    <ComboboxField<string, TPerson>
      // The names come in after the first look
      key={people.length}
      multiple
      size="lg"
      label={label}
      placeholder={placeholder}
      items={people}
      getItemValue={({ id }) => id}
      getItemLabel={({ name }) => name}
      value={value}
      onValueChange={onChange}
      overflowLabel={(count, { visibleCount }) =>
        t(visibleCount > 0 ? "reports.filter.more" : "reports.filter.selected", { count })
      }
      selectAllLabel={t("reports.filter.select_all")}
      searchLabel={t("reports.filter.search")}
      empty={t("reports.filter.no_match")}
      hint={hint}
      error={error}
    />
  );
});
