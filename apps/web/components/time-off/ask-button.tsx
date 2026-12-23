/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// hooks
import { useIsModuleOn } from "@/hooks/use-modules";

/** From another page to the form for time off. Not there while time off is turned off. */
export function AskTimeOffButton({ workspaceSlug }: { workspaceSlug: string }) {
  // hooks
  const isOn = useIsModuleOn(workspaceSlug, "time_off");
  const { t } = useTranslation();
  if (!isOn) return null;

  // A phone has no room for it next to the page's own buttons. The menu goes there too
  return (
    <span className="hidden sm:block">
      <Button
        variant="secondary"
        size="md"
        stretch="auto"
        nativeButton={false}
        label={t("time_off.ask")}
        render={<Link href={`/${workspaceSlug}/time-off/?ask=1`} />}
      />
    </span>
  );
}
