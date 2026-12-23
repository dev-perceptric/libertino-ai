/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { useTranslation } from "@plane/i18n";
import type { TApprovalMember } from "@plane/types";
// components
import { PeopleList } from "@/components/common/people-list";
import { PersonLabel } from "@/components/common/person-label";
// local imports
import { StandInDialog } from "./stand-in-dialog";
import { useStandInText } from "./use-stand-in-text";

const ANY_ADMIN = "any";

type TOption = { id: string; name: string };

type Props = {
  workspaceSlug: string;
  people: TApprovalMember[];
  onPickManager: (person: TApprovalMember, managerId: string | null) => Promise<void>;
};

/** Everyone on the team with who decides for them, and who steps in for them. */
export function ManagersTable(props: Props) {
  const { workspaceSlug, people, onPickManager } = props;
  // states
  const [awayId, setAwayId] = useState<string | undefined>();
  const [isAwayOpen, setIsAwayOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { contains } = useFilter();
  const getStandInText = useStandInText("short");
  // derived values
  const options: TOption[] = people.map(({ user_id, name }) => ({ id: user_id, name }));
  const away = people.find(({ user_id }) => user_id === awayId);

  return (
    <>
      <PeopleList people={people} searchLabel={t("approvals.away.find")}>
        {(person) => (
          <div className="grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_18rem_minmax(0,1fr)] md:items-center md:gap-4">
            <PersonLabel name={person.name} avatarUrl={person.avatar_url} />
            {/* A combobox is never narrower than 18rem by itself, and a small phone has less */}
            <div className="flex min-w-0 flex-col gap-1 [&_.min-w-72]:min-w-0">
              <span aria-hidden="true" className="text-caption-md-regular text-tertiary">
                {t("approvals.settings.manager")}
              </span>
              <ComboboxField<string, TOption>
                size="md"
                aria-label={t("approvals.settings.manager_of", { name: person.name })}
                items={[
                  { id: ANY_ADMIN, name: t("approvals.settings.any_admin") },
                  ...options.filter(({ id }) => id !== person.user_id),
                ]}
                value={person.manager_id ?? ANY_ADMIN}
                onValueChange={(value) => {
                  const managerId = !value || value === ANY_ADMIN ? null : value;
                  if (managerId !== person.manager_id) void onPickManager(person, managerId);
                }}
                getItemValue={(option) => option.id}
                getItemLabel={(option) => option.name}
                filter={(option, query) => contains(option.name, query)}
                empty={t("common.search.no_matches_found")}
                searchLabel={t("approvals.away.find")}
              />
            </div>
            <div className="flex min-w-0 flex-col items-start gap-1">
              <span aria-hidden="true" className="text-caption-md-regular text-tertiary">
                {t("approvals.settings.stand_in")}
              </span>
              <span className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1">
                {person.stand_in && (
                  <span className="min-w-0 text-body-xs-regular break-words text-primary">
                    {getStandInText(person.stand_in)}
                  </span>
                )}
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  label={t(person.stand_in ? "approvals.away.change" : "approvals.settings.add")}
                  aria-label={`${t(person.stand_in ? "approvals.away.change" : "approvals.settings.add")}: ${t("approvals.settings.stand_in_of", { name: person.name })}`}
                  onClick={() => {
                    setAwayId(person.user_id);
                    setIsAwayOpen(true);
                  }}
                />
              </span>
            </div>
          </div>
        )}
      </PeopleList>
      {away && (
        <StandInDialog
          key={away.user_id}
          workspaceSlug={workspaceSlug}
          person={{ id: away.user_id, name: away.name }}
          options={options.filter(({ id }) => id !== away.user_id)}
          standIn={away.stand_in}
          isOpen={isAwayOpen}
          onClose={() => setIsAwayOpen(false)}
        />
      )}
    </>
  );
}
