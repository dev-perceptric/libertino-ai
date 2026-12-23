/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
// plane imports
import { IconButton } from "@makeplane/propel/elements/icon-button";
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { ApproverOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// hooks
import { useApprovalCount } from "@/hooks/use-approvals";

const MOST_SHOWN = 9;

/** The way to the approvals, with how many wait. Only there for people who are asked for a yes. */
export const ApprovalsButton = observer(function ApprovalsButton(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const pathname = usePathname();
  const { count, isUsed } = useApprovalCount(workspaceSlug);
  const { t } = useTranslation();
  if (!isUsed) return null;
  // derived values
  const href = `/${workspaceSlug}/approvals/`;
  const isCurrent = pathname?.startsWith(href);
  const label = count > 0 ? t("approvals.waiting", { count }) : t("approvals.title");

  return (
    <Tooltip label={label} side="bottom">
      <IconButton
        variant="ghost"
        size="md"
        aria-label={label}
        aria-current={isCurrent ? "page" : undefined}
        render={
          <Link href={href} className={isCurrent ? "bg-layer-transparent-selected !text-icon-primary" : undefined} />
        }
      >
        <span className="relative flex">
          <ApproverOutline className="size-4.5" />
          {count > 0 && (
            <span className="absolute -top-1.5 -right-2 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-danger-primary px-0.5 text-[0.625rem] leading-none font-semibold text-on-color tabular-nums">
              {count > MOST_SHOWN ? `${MOST_SHOWN}+` : count}
            </span>
          )}
        </span>
      </IconButton>
    </Tooltip>
  );
});
