/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { FileOutline, LinkOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TPortalFileRow } from "@plane/types";
import { convertBytesToSize, getFileExtension, renderFormattedDate } from "@plane/utils";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { PageHead } from "@/components/core/page-title";
import { getFileIcon } from "@/components/icons";
// local imports
import { usePortal, usePortalFiles } from "./context";
import { PortalHeader } from "./header";
import { PortalListLoader, PortalLoadError } from "./load-states";

const isLink = (file: TPortalFileRow) => !file.url.startsWith("/");

export function PortalFiles() {
  // hooks
  const { portal, getPath, getFileUrl } = usePortal();
  const { data: files, error, mutate } = usePortalFiles();
  const { t } = useTranslation();

  const columns: DataTableColumn<TPortalFileRow>[] = [
    {
      key: "name",
      content: t("client_portal.files.name"),
      tdRender: (file) => (
        <a
          href={getFileUrl(file.url)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex max-w-80 min-w-48 items-center gap-2 text-body-xs-medium text-primary hover:underline"
        >
          <span className="flex size-5 shrink-0 items-center justify-center text-tertiary">
            {isLink(file) ? <LinkOutline className="size-4" /> : getFileIcon(getFileExtension(file.name), 18)}
          </span>
          <span className="truncate">{file.name}</span>
        </a>
      ),
    },
    {
      key: "request",
      content: t("client_portal.files.request"),
      tdRender: (file) => (
        <Link
          href={getPath(`requests/${file.item_id}`)}
          className="block max-w-60 truncate text-body-xs-regular text-secondary hover:underline"
        >
          {file.item_name}
        </Link>
      ),
    },
    {
      key: "from",
      content: t("client_portal.files.from"),
      tdRender: (file) => (
        <span className="text-body-xs-regular text-secondary">{file.from_team ? portal.name : file.company_name}</span>
      ),
    },
    {
      key: "version",
      content: t("client_portal.files.version"),
      tdRender: (file) =>
        file.version ? (
          <Badge
            variant={file.approved ? "success" : "neutral"}
            size="sm"
            label={
              file.approved
                ? t("client_portal.review.version_approved", { version: file.version })
                : t("client_portal.review.version", { version: file.version })
            }
          />
        ) : null,
    },
    {
      key: "size",
      content: t("client_portal.files.size"),
      tdRender: (file) => (
        <span className="text-body-xs-regular text-secondary">{file.size ? convertBytesToSize(file.size) : null}</span>
      ),
    },
    {
      key: "added_at",
      content: t("client_portal.files.added"),
      tdRender: (file) => (
        <span className="text-body-xs-regular text-secondary">{renderFormattedDate(file.added_at)}</span>
      ),
    },
  ];

  return (
    <>
      <PageHead title={`${portal.name} - ${t("client_portal.files.title")}`} />
      <PortalHeader icon={<FileOutline className="size-4 text-tertiary" />} label={t("client_portal.files.title")} />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-6">
        {files ? (
          files.length > 0 ? (
            <DataTable<TPortalFileRow>
              columns={columns}
              data={files}
              keyExtractor={(file) => `${file.item_id}_${file.version ?? "own"}_${file.id}`}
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
