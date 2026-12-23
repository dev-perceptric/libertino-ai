/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TTaxRate, TTaxRatePayload } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showErrorToast } from "@/components/client-portal/team/helper";
import { usePercent } from "@/components/invoices/helper";
// hooks
import { billingService, useBillingSettings, useTaxRates } from "@/hooks/use-billing";
// local imports
import { TaxRateDialog } from "./tax-rate-dialog";

/** The rates that can be on a line. One that's on a sent invoice can only be archived. */
export function TaxRates(props: { workspaceSlug: string; canEdit: boolean }) {
  const { workspaceSlug, canEdit } = props;
  // states
  const [editing, setEditing] = useState<TTaxRate | undefined>();
  const [isEditing, setIsEditing] = useState(false);
  const [toDelete, setToDelete] = useState<TTaxRate | undefined>();
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const { data: rates, error, mutate } = useTaxRates(workspaceSlug);
  const { mutate: reloadSettings } = useBillingSettings(workspaceSlug);
  const formatPercent = usePercent();
  const { t } = useTranslation();

  // With a rate we need a tax number, so what's missing can change too
  const reload = () => Promise.all([mutate(), reloadSettings()]);

  const change = async (rate: TTaxRate, data: TTaxRatePayload) => {
    try {
      await billingService.updateTaxRate(workspaceSlug, rate.id, data);
      await reload();
    } catch (problem) {
      showErrorToast(t("invoices.failed"), problem, t("client_portal.common.try_again"));
    }
  };

  // Two states, so the title stays while the window closes
  const open = (rate?: TTaxRate) => {
    setEditing(rate);
    setIsEditing(true);
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setIsDeleting(true);
    try {
      await billingService.deleteTaxRate(workspaceSlug, toDelete.id);
      await reload();
      setToDelete(undefined);
    } catch (problem) {
      showErrorToast(t("invoices.failed"), problem, t("client_portal.common.try_again"));
    }
    setIsDeleting(false);
  };

  if (!rates) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body-xs-regular text-secondary">{t("billing_settings.tax.bookkeeper")}</p>
      {rates.length ? (
        <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">
          {rates.map((rate) => (
            <li key={rate.id} className="flex items-center gap-3 py-2.5">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-body-xs-medium break-words text-primary">{rate.name}</span>
                  {rate.is_default && <Badge variant="brand" size="sm" label={t("billing_settings.tax.default")} />}
                  {rate.is_archived && <Badge variant="neutral" size="sm" label={t("billing_settings.tax.archived")} />}
                </span>
                {rate.note && (
                  <span className="text-caption-md-regular break-words text-tertiary">{rate.note}</span>
                )}
              </div>
              <span className="text-body-xs-regular text-primary tabular-nums">{formatPercent(rate.percent)}</span>
              {canEdit && (
                <Menu>
                  <MenuTrigger
                    render={
                      <IconButton
                        variant="ghost"
                        size="md"
                        aria-label={t("billing_settings.tax.more", { name: rate.name })}
                        icon={<Icon icon={MoreHorizontalOutline} />}
                      />
                    }
                  />
                  <MenuContent side="bottom" align="end">
                    <MenuItem label={t("billing_settings.tax.edit")} onClick={() => open(rate)} />
                    {!rate.is_default && !rate.is_archived && (
                      <MenuItem
                        label={t("billing_settings.tax.make_default")}
                        onClick={() => void change(rate, { is_default: true })}
                      />
                    )}
                    <MenuItem
                      label={t(rate.is_archived ? "billing_settings.tax.bring_back" : "billing_settings.tax.archive")}
                      onClick={() => void change(rate, { is_archived: !rate.is_archived })}
                    />
                    {!rate.is_used && (
                      <MenuItem
                        variant="danger"
                        label={t("billing_settings.tax.delete")}
                        onClick={() => setToDelete(rate)}
                      />
                    )}
                  </MenuContent>
                </Menu>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-md border border-dashed border-subtle px-3 py-4 text-body-xs-regular text-tertiary">
          {t("billing_settings.tax.empty")}
        </p>
      )}
      {canEdit && (
        <div>
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("billing_settings.tax.add")}
            onClick={() => open()}
          />
        </div>
      )}
      <TaxRateDialog
        workspaceSlug={workspaceSlug}
        isOpen={isEditing}
        rate={editing}
        isFirst={!rates.some(({ is_archived }) => !is_archived)}
        onSaved={reload}
        onClose={() => setIsEditing(false)}
      />
      <ConfirmDialog
        isOpen={Boolean(toDelete)}
        title={t("billing_settings.tax.delete_title", { name: toDelete?.name ?? "" })}
        content={t("billing_settings.tax.delete_description")}
        primaryButtonText={{
          loading: t("client_portal.common.removing"),
          default: t("billing_settings.tax.delete"),
        }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isDeleting}
        handleClose={() => setToDelete(undefined)}
        handleSubmit={handleDelete}
      />
    </div>
  );
}
