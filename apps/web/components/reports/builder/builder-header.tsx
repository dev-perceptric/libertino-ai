/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { AnalyticsOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
// components
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
// local imports
import { getReportUrl } from "../helper";

/** Where you are, and what you can do with the report. */
export function BuilderHeader(props: { workspaceSlug: string; name?: string; children?: ReactNode }) {
  const { workspaceSlug, name, children } = props;
  const { t } = useTranslation();

  return (
    <AppHeader
      header={
        <Header>
          <Header.LeftItem>
            <Breadcrumbs>
              <Breadcrumbs.Item
                component={
                  <BreadcrumbLink
                    label={t("reports.title")}
                    href={getReportUrl(workspaceSlug)}
                    icon={<AnalyticsOutline className="size-4 text-tertiary" />}
                  />
                }
              />
              {name && <Breadcrumbs.Item component={<BreadcrumbLink label={name} isLast />} isLast />}
            </Breadcrumbs>
          </Header.LeftItem>
          <Header.RightItem>{children}</Header.RightItem>
        </Header>
      }
    />
  );
}
