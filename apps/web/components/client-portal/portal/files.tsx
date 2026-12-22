/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { FileOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
// components
import { PageHead } from "@/components/core/page-title";
// local imports
import { ClientFilesTable } from "../common/files-table";
import { usePortal, usePortalFiles } from "./context";
import { PortalHeader } from "./header";
import { PortalListLoader, PortalLoadError } from "./load-states";

export function PortalFiles() {
  // hooks
  const { portal, getPath, getFileUrl } = usePortal();
  const { data: files, error, mutate } = usePortalFiles();
  const { t } = useTranslation();

  return (
    <>
      <PageHead title={`${portal.name} - ${t("client_portal.files.title")}`} />
      <PortalHeader icon={<FileOutline className="size-4 text-tertiary" />} label={t("client_portal.files.title")} />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-6">
        {files ? (
          files.length > 0 ? (
            <ClientFilesTable
              files={files}
              teamName={portal.name}
              getFileUrl={getFileUrl}
              getItemHref={(file) => getPath(`requests/${file.item_id}`)}
            />
          ) : (
            <EmptyStateCompact
              assetKey="project"
              title={t("client_portal.files.empty_title")}
              description={t("client_portal.files.empty_description")}
              rootClassName="py-10"
            />
          )
        ) : error ? (
          <PortalLoadError onRetry={() => void mutate()} />
        ) : (
          <PortalListLoader />
        )}
      </div>
    </>
  );
}
