/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import { useBlocker } from "react-router";

/** Asks before the browser's Back button drops changes that aren't saved. Links have useReloadConfirmations. */
export const useBackConfirmation = (hasChanges: boolean, message: string) => {
  const blocker = useBlocker(({ historyAction }) => hasChanges && historyAction === "POP");

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    if (confirm(message)) blocker.proceed();
    else blocker.reset();
  }, [blocker, message]);
};
