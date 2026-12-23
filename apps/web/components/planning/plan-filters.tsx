/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { Icon } from "@makeplane/propel/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@makeplane/propel/components/popover";
import { FilterOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TPlan, TPlanViewSettings } from "@plane/types";
// hooks
import { useIsModuleOn } from "@/hooks/use-modules";
// local imports
import { countFilters, NO_FILTERS } from "./use-plan-view";

type TOption = { id: string; name: string };
type TFilters = Pick<TPlanViewSettings, "person_ids" | "project_ids" | "client_ids">;

type Props = {
  workspaceSlug: string;
  plan: TPlan;
  view: TPlanViewSettings;
  size?: "md" | "lg";
  onChange: (filters: Partial<TFilters>) => void;
};

/** Which people, projects and clients are on the board. */
export function PlanFilters(props: Props) {
  const { workspaceSlug, plan, view, size = "md", onChange } = props;
  // hooks
  const { contains } = useFilter();
  const { t } = useTranslation();
  const isClientsOn = useIsModuleOn(workspaceSlug, "clients");
  // derived values
  const count = countFilters(view);
  const fields: { key: keyof TFilters; label: string; all: string; options: TOption[] }[] = [
    {
      key: "person_ids",
      label: t("planning.filter.people"),
      all: t("planning.filter.all"),
      options: [...plan.people, ...plan.placeholders].map(({ id, name }) => ({ id, name })),
    },
    {
      key: "project_ids",
      label: t("planning.filter.projects"),
      all: t("planning.filter.any_project"),
      options: plan.projects.map(({ id, name }) => ({ id, name })),
    },
    ...(isClientsOn
      ? [
          {
            key: "client_ids" as const,
            label: t("planning.filter.clients"),
            all: t("planning.filter.any_client"),
            options: plan.clients,
          },
        ]
      : []),
  ];

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="secondary"
            size={size}
            stretch="auto"
            icon={<Icon icon={FilterOutline} />}
            label={count ? t("planning.filter.active", { count }) : t("planning.filter.action")}
          />
        }
      />
      <PopoverContent align="end" aria-label={t("planning.filter.action")}>
        <div className="flex w-72 flex-col gap-4">
          {fields.map(({ key, label, all, options }) => (
            <ComboboxField<string, TOption>
              key={key}
              multiple
              size="md"
              label={label}
              items={options}
              // An old link can ask for someone who isn't here anymore
              value={view[key].filter((id) => options.some((option) => option.id === id))}
              onValueChange={(ids) => onChange({ [key]: ids })}
              getItemValue={(option) => option.id}
              getItemLabel={(option) => option.name}
              filter={(option, query) => contains(option.name, query)}
              empty={t("common.search.no_matches_found")}
              searchLabel={label}
              placeholder={all}
              selectAllLabel={t("planning.filter.select_all")}
              overflowLabel={(more) => t("planning.filter.more", { count: more })}
            />
          ))}
          <Button
            variant="ghost"
            size="md"
            stretch="full"
            label={t("planning.empty.clear")}
            disabled={!count}
            onClick={() => onChange(NO_FILTERS)}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
