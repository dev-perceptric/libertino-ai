/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { useSWRConfig } from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// components
import { useShowProblem } from "@/components/invoices/helper";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";

type Props = {
  workspaceSlug: string;
  label: string;
  /** Says what it's for, when there are more of them */
  fullLabel: string;
  make: () => Promise<{ invoice_id: string }>;
};

/** Makes a draft of one part or period, and opens it. */
export function MakeDraftButton({ workspaceSlug, label, fullLabel, make }: Props) {
  // states
  const [isMaking, setIsMaking] = useState(false);
  // router
  const router = useAppRouter();
  // hooks
  const { mutate } = useSWRConfig();
  const { t } = useTranslation();
  const showProblem = useShowProblem();

  const handleClick = async () => {
    setIsMaking(true);
    try {
      const { invoice_id } = await make();
      router.push(`/${workspaceSlug}/invoices/${invoice_id}/`);
    } catch (problem) {
      showProblem(problem, t("planned_invoices.plan.failed"));
      setIsMaking(false);
    }
    // Someone else can have made it in the meantime
    void mutate((key) => typeof key === "string" && key.startsWith("TIME_TRACKING"));
  };

  return (
    <Button
      variant="secondary"
      size="sm"
      stretch="auto"
      label={label}
      aria-label={fullLabel}
      loading={isMaking}
      onClick={() => void handleClick()}
    />
  );
}
