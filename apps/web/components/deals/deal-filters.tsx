/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Toggle } from "@makeplane/propel/components/toggle";
import { useTranslation } from "@plane/i18n";
import type { TDealFilters } from "@plane/types";
// hooks
import { useClients } from "@/hooks/use-clients";
import { useDealStages } from "@/hooks/use-deals";
import { useTeam } from "@/hooks/use-team";
// local imports
import { isOpenStage, useDealNames } from "./helper";
import { cleanFilters, DEAL_CLOSES, DEAL_STATES } from "./use-deals-address";

const ANY = "any";
const SEARCH_DELAY = 300;

type Props = {
  workspaceSlug: string;
  filters: TDealFilters;
  /** The board only has open deals, with a column for each stage. */
  isBoard: boolean;
  onChange: (filters: TDealFilters) => void;
};

/** What narrows down the board and the list. */
export const DealFilterBar = observer(function DealFilterBar(props: Props) {
  const { workspaceSlug, filters, isBoard, onChange } = props;
  // states
  const [search, setSearch] = useState(filters.search ?? "");
  const [sent, setSent] = useState(filters.search ?? "");
  // hooks
  const team = useTeam();
  const { data: clients } = useClients(workspaceSlug);
  const { data: stages } = useDealStages(workspaceSlug);
  const names = useDealNames();
  const { t } = useTranslation();

  // A saved view or the button that clears everything changes it from outside
  const current = filters.search ?? "";
  if (current !== sent) {
    setSent(current);
    setSearch(current);
  }

  useEffect(() => {
    const wanted = search.trim();
    if (wanted === sent) return;
    const timer = setTimeout(() => {
      setSent(wanted);
      onChange({ ...filters, search: wanted });
    }, SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [search, sent, filters, onChange]);

  const change = (data: TDealFilters): void => onChange({ ...filters, ...data });
  const pick =
    (field: "owner" | "client" | "stage") =>
    (value: string | null): void =>
      change({ [field]: value && value !== ANY ? value : undefined });

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("deals.filters.label")}>
      <div className="w-full sm:w-56">
        <InputField
          size="lg"
          orientation="vertical"
          type="search"
          name="search"
          autoComplete="off"
          aria-label={t("deals.filters.search")}
          placeholder={t("deals.filters.search")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {!isBoard && (
        <>
          <SelectField
            variant="pill"
            size="md"
            aria-label={t("deals.filters.state")}
            options={DEAL_STATES.map((value) => ({ value, label: t(`deals.filters.states.${value}`) }))}
            value={filters.state ?? "open"}
            onValueChange={(state) => change({ state: state ?? undefined, stage: undefined })}
          />
          {(filters.state ?? "open") === "open" && (
            <SelectField
              variant="pill"
              size="md"
              aria-label={t("deals.filters.stage")}
              options={[
                { value: ANY, label: t("deals.filters.any_stage") },
                ...(stages?.stages ?? [])
                  .filter(isOpenStage)
                  .map((stage) => ({ value: stage.id, label: names.stage(stage) })),
              ]}
              value={filters.stage ?? ANY}
              onValueChange={pick("stage")}
            />
          )}
        </>
      )}
      <SelectField
        variant="pill"
        size="md"
        aria-label={t("deals.fields.owner")}
        options={[
          { value: ANY, label: t("deals.filters.any_owner") },
          ...team.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        value={filters.owner ?? ANY}
        onValueChange={pick("owner")}
      />
      <SelectField
        variant="pill"
        size="md"
        aria-label={t("deals.fields.client")}
        options={[
          { value: ANY, label: t("deals.filters.any_client") },
          ...(clients ?? []).map(({ id, name }) => ({ value: id, label: name })),
        ]}
        value={filters.client ?? ANY}
        onValueChange={pick("client")}
      />
      <SelectField
        variant="pill"
        size="md"
        aria-label={t("deals.closes")}
        options={[
          { value: ANY, label: t("deals.filters.any_close") },
          ...DEAL_CLOSES.map((value) => ({ value, label: t(`deals.filters.closes.${value}`) })),
        ]}
        value={filters.closes ?? ANY}
        onValueChange={(value) => change({ closes: DEAL_CLOSES.find((one) => one === value) })}
      />
      <Toggle
        size="md"
        label={t("deals.filters.late_steps")}
        pressed={Boolean(filters.late_steps)}
        onPressedChange={(pressed) => change({ late_steps: pressed || undefined })}
      />
      {Object.keys(cleanFilters(filters)).length > 0 && (
        <Button
          variant="ghost"
          size="md"
          stretch="auto"
          label={t("deals.filters.clear")}
          onClick={() => onChange({})}
        />
      )}
    </div>
  );
});
