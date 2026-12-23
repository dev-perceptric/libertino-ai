/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { OverdueOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TDeal } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import { useShortDay } from "./helper";

/** Something that's late: red, with an icon and the word for people who can't see the red. */
export function LateText(props: { isLate: boolean; children: ReactNode; className?: string }) {
  const { isLate, children, className } = props;
  // hooks
  const { t } = useTranslation();

  if (!isLate) return <span className={className}>{children}</span>;
  return (
    <span className={cn("inline-flex items-center gap-1", className, "text-danger-primary")}>
      <Icon icon={OverdueOutline} />
      <span>
        <span className="sr-only">{t("deals.late")}: </span>
        {children}
      </span>
    </span>
  );
}

/** "Call about the date · Dec 18" */
export function NextStepText(props: { step: TDeal["next_step"] }) {
  const { step } = props;
  // hooks
  const formatDay = useShortDay();
  const { t } = useTranslation();

  if (!step) return <span className="text-tertiary">{t("deals.steps.none")}</span>;
  return (
    <span className="flex min-w-0 flex-col">
      <span className="line-clamp-2 break-words whitespace-normal">{step.text}</span>
      {step.due_on && (
        <LateText isLate={step.is_late} className="text-caption-md-regular">
          {formatDay(step.due_on)}
        </LateText>
      )}
    </span>
  );
}
