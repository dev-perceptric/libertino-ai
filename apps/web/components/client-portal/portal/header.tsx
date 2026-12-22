/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { Header, Row } from "@plane/blocks/layout";
// components
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";

type Props = {
  icon: ReactNode;
  label: string;
  href?: string;
  /** The open page, when it sits below `label`. */
  current?: string;
  action?: ReactNode;
};

/** The bar above every portal page. Same as the app's header, without the sidebar controls. */
export function PortalHeader(props: Props) {
  const { icon, label, href, current, action } = props;

  return (
    <Row className="z-[18] flex h-12 w-full shrink-0 items-center gap-2 border-b border-subtle bg-surface-1">
      <Header>
        <Header.LeftItem>
          <Breadcrumbs>
            <Breadcrumbs.Item component={<BreadcrumbLink href={href} label={label} icon={icon} isLast={!current} />} />
            {current && <Breadcrumbs.Item component={<BreadcrumbLink label={current} isLast />} />}
          </Breadcrumbs>
        </Header.LeftItem>
        {action && <Header.RightItem>{action}</Header.RightItem>}
      </Header>
    </Row>
  );
}
