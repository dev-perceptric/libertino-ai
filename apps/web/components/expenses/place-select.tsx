/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import { observer } from "mobx-react";
// plane imports
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { useTranslation } from "@plane/i18n";
// hooks
import { useBudgets } from "@/hooks/use-budgets";
import { useClients } from "@/hooks/use-clients";

/** On a budget, or for a client whose budget isn't known yet, or neither. */
export type TPlace = { budget_id: string | null; client_id: string | null };

const LATER = "later";
const BUDGET = "budget:";
const CLIENT = "client:";

type TOption = { value: string; label: string; hint: string };

const toValue = ({ budget_id, client_id }: TPlace) => {
  if (budget_id) return `${BUDGET}${budget_id}`;
  return client_id ? `${CLIENT}${client_id}` : LATER;
};

const toPlace = (value: string): TPlace => ({
  budget_id: value.startsWith(BUDGET) ? value.slice(BUDGET.length) : null,
  client_id: value.startsWith(CLIENT) ? value.slice(CLIENT.length) : null,
});

const getValue = (option: TOption) => option.value;
const getLabel = (option: TOption) => option.label;

type Props = {
  workspaceSlug: string;
  value: TPlace;
  /** What it's on now, for one that's finished or archived since. */
  current?: { budget: { id: string; name: string } | null; client: { id: string; name: string } | null };
  error?: string;
  onChange: (place: TPlace) => void;
};

/** What an expense is for, in one field: a budget, a client, or later. */
export const PlaceSelect = observer(function PlaceSelect(props: Props) {
  const { workspaceSlug, value, current, error, onChange } = props;
  // hooks
  const { data } = useBudgets(workspaceSlug);
  const { data: clients } = useClients(workspaceSlug);
  const { t } = useTranslation();

  const options = useMemo(() => {
    const budgets = (data?.budgets ?? []).filter(({ id, state }) => state === "active" || id === current?.budget?.id);
    const companies = (clients ?? []).filter(({ id, archived_at }) => !archived_at || id === current?.client?.id);
    const all: TOption[] = [
      { value: LATER, label: t("expenses.where.later"), hint: "" },
      ...budgets.map(({ id, name, client_name }) => ({ value: `${BUDGET}${id}`, label: name, hint: client_name })),
      ...companies.map(({ id, name }) => ({ value: `${CLIENT}${id}`, label: name, hint: t("expenses.where.client") })),
    ];
    const own: (TOption | false | undefined)[] = [
      current?.budget && { value: `${BUDGET}${current.budget.id}`, label: current.budget.name, hint: "" },
      current?.client && {
        value: `${CLIENT}${current.client.id}`,
        label: current.client.name,
        hint: t("expenses.where.client"),
      },
    ];
    // It can be on a budget this person can't open
    return [
      ...all,
      ...own.filter((option): option is TOption =>
        Boolean(option && !all.some((other) => other.value === option.value))
      ),
    ];
  }, [data, clients, current, t]);
  const picked = toValue(value);

  return (
    <ComboboxField<string, TOption>
      size="lg"
      label={t("expenses.where.label")}
      hint={picked === LATER ? t("expenses.where.later_about") : undefined}
      error={error}
      items={options}
      value={picked}
      onValueChange={(next) => {
        if (next) onChange(toPlace(next));
      }}
      getItemValue={getValue}
      getItemLabel={getLabel}
      getItemProps={({ hint }) =>
        hint ? { trailing: <span className="text-caption-md-regular text-tertiary">{hint}</span> } : {}
      }
      empty={t("common.search.no_matches_found")}
      searchLabel={t("common.search.label")}
    />
  );
});
