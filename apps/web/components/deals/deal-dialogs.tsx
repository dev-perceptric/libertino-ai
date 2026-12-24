/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// hooks
import { useCanSeeDeals } from "@/hooks/use-deals";
// local imports
import { LoseDialog } from "./close/lose-dialog";
import { WinWizard } from "./close/win-wizard";
import { NewDealDialog } from "./new-deal-dialog";

/** The dialogs about deals that open from more than one page. */
export const DealDialogs = observer(function DealDialogs(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const canSee = useCanSeeDeals(workspaceSlug);

  if (!canSee) return null;
  return (
    <>
      <NewDealDialog workspaceSlug={workspaceSlug} />
      <WinWizard workspaceSlug={workspaceSlug} />
      <LoseDialog workspaceSlug={workspaceSlug} />
    </>
  );
});
