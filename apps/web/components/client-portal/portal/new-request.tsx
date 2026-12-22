/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { useSWRConfig } from "swr";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { ChevronRightOutline, WorkItemsOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// components
import { PageHead } from "@/components/core/page-title";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
// local imports
import { portalService, usePortal } from "./context";
import { PortalHeader } from "./header";
import { PortalRequestForm } from "./request-form";

export function PortalNewRequest() {
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const router = useAppRouter();
  const { mutate } = useSWRConfig();
  const { t } = useTranslation();
  // Someone can be a client through two companies
  const companies = portal.companies.filter((row) => row.request_types.length > 0);
  // states
  const [companyId, setCompanyId] = useState(companies[0]?.id);
  const [requestTypeId, setRequestTypeId] = useState<string | undefined>();
  // derived values
  const company = companies.find((row) => row.id === companyId);
  const requestTypes = company?.request_types ?? [];
  const requestType =
    requestTypes.length === 1 ? requestTypes[0] : requestTypes.find((row) => row.id === requestTypeId);

  return (
    <>
      <PageHead title={`${portal.name} - ${t("client_portal.request.new")}`} />
      <PortalHeader
        icon={<WorkItemsOutline className="size-4 text-tertiary" />}
        label={t("client_portal.requests.title")}
        href={getPath("requests")}
        current={t("client_portal.request.new")}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-8">
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-6">
          {preview || !company ? (
            <EmptyStateCompact
              assetKey="work-item"
              title={t("client_portal.request.unavailable_title")}
              description={
                preview
                  ? t("client_portal.request.preview_description")
                  : t("client_portal.request.unavailable_description", { portal: portal.name })
              }
              rootClassName="py-10"
            />
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <h1 className="text-h4-semibold text-primary">
                  {requestType ? requestType.name : t("client_portal.request.pick_type")}
                </h1>
                <p className="text-body-sm-regular whitespace-pre-wrap text-tertiary">
                  {requestType
                    ? requestType.description || t("client_portal.request.form_description")
                    : t("client_portal.request.pick_type_description")}
                </p>
              </div>
              {companies.length > 1 && (
                <SelectField
                  size="xl"
                  label={t("client_portal.request.company")}
                  options={companies.map((row) => ({ value: row.id, label: row.name }))}
                  value={company.id}
                  onValueChange={(value) => {
                    if (!value) return;
                    setCompanyId(value);
                    setRequestTypeId(undefined);
                  }}
                />
              )}
              {requestType ? (
                <PortalRequestForm
                  key={`${company.id}_${requestType.id}`}
                  requestType={requestType}
                  submitLabel={t("client_portal.request.send")}
                  onCancel={() =>
                    requestTypes.length > 1 ? setRequestTypeId(undefined) : router.push(getPath("requests"))
                  }
                  onSubmit={async (data) => {
                    const item = await portalService.createRequest(slug, {
                      company_id: company.id,
                      request_type_id: requestType.id,
                      ...data,
                    });
                    void mutate(`PORTAL_ITEMS_${slug}_`);
                    void mutate(`PORTAL_FILES_${slug}_`);
                    setToast({
                      type: "success",
                      title: t("client_portal.request.sent"),
                      message: t("client_portal.request.sent_message", { portal: portal.name }),
                    });
                    router.push(getPath(`requests/${item.id}`));
                  }}
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {requestTypes.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => setRequestTypeId(row.id)}
                        className="flex w-full items-center justify-between gap-4 rounded-lg border border-subtle bg-layer-2 px-4 py-3 text-left outline-none hover:bg-layer-2-hover focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
                      >
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-body-sm-medium text-primary">{row.name}</span>
                          {row.description && (
                            <span className="text-body-xs-regular text-tertiary">{row.description}</span>
                          )}
                        </span>
                        <ChevronRightOutline className="size-4 shrink-0 text-tertiary" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
