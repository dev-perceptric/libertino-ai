/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
import type { TLostReason, TLostReasons } from "@plane/types";
// components
import { TextCell } from "@/components/budgets/lines/text-cell";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { SettingsHeading } from "@/components/settings/heading";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useLostReasons, useReloadDeals } from "@/hooks/use-deals";
// services
import { DealService } from "@/services/deal.service";
// local imports
import { useDealNames } from "../helper";

const dealService = new DealService();

const MAX_NAME = 80;

/** What someone can pick when a deal is lost. An archived reason stays on the deals that have it. */
export function LostReasons(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [name, setName] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  // hooks
  const { data, error, mutate } = useLostReasons(workspaceSlug);
  const reload = useReloadDeals();
  const names = useDealNames();
  const { t } = useTranslation();

  const save = async (request: Promise<TLostReasons>): Promise<"saved" | "failed"> => {
    try {
      await mutate(await request, { revalidate: false });
      void reload();
      return "saved";
    } catch (saveError) {
      showTimeError(t("deals.not_saved"), saveError, t("client_portal.common.try_again"));
      return "failed";
    }
  };

  const handleAdd = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!name.trim()) return;
    setIsAdding(true);
    if ((await save(dealService.addReason(workspaceSlug, name.trim()))) === "saved") setName("");
    setIsAdding(false);
  };

  const renderReason = (reason: TLostReason) => {
    const text = names.reason(reason);
    const action = t(reason.is_archived ? "deals.settings.bring_back" : "deals.settings.archive");
    return (
      <li key={reason.id} className="flex min-h-11 items-center gap-2 border-b border-subtle">
        <span className="min-w-0 flex-1">
          <TextCell
            label={t("deals.settings.reason_name")}
            shown={text}
            typed={text}
            isStrong
            maxLength={MAX_NAME}
            onSave={async (typed) =>
              typed ? save(dealService.updateReason(workspaceSlug, reason.id, { name: typed })) : "dropped"
            }
          />
        </span>
        {reason.is_archived && <Badge variant="neutral" size="sm" label={t("budgets.prices.archived")} />}
        <Button
          variant="ghost"
          size="sm"
          stretch="auto"
          label={action}
          aria-label={`${action}: ${text}`}
          onClick={() =>
            void save(dealService.updateReason(workspaceSlug, reason.id, { is_archived: !reason.is_archived }))
          }
        />
      </li>
    );
  };

  const renderBody = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    return (
      <>
        {data.reasons.length > 0 && (
          <ul className="flex flex-col border-t border-subtle">{data.reasons.map(renderReason)}</ul>
        )}
        <form onSubmit={(e) => void handleAdd(e)} noValidate className="flex flex-wrap items-end gap-2">
          <span className="min-w-48 flex-1 sm:max-w-80">
            <InputField
              size="md"
              orientation="vertical"
              name="reason_name"
              autoComplete="off"
              label={t("deals.settings.new_reason")}
              maxLength={MAX_NAME}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </span>
          <Button
            type="submit"
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("deals.settings.add_reason")}
            loading={isAdding}
            disabled={!name.trim()}
          />
        </form>
      </>
    );
  };

  return (
    <section className="flex flex-col gap-4">
      <SettingsHeading
        variant="h5"
        title={t("deals.settings.reasons")}
        description={t("deals.settings.reasons_description")}
      />
      {renderBody()}
    </section>
  );
}
