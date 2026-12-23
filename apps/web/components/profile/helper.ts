/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useParams } from "next/navigation";
// plane imports
import { PROFILE_ADMINS_TAB, PROFILE_PLAN_TAB, PROFILE_VIEWER_TAB } from "@plane/constants";
// hooks
import { useUser } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";

type TProfileAccess = {
  isAuthorized: boolean;
  /** It's the reader's own page. */
  isOwn: boolean;
  isPlanningOn: boolean;
};

/** The tabs of someone's page. Their plan is only for themselves. */
export const getProfileTabs = ({ isAuthorized, isOwn, isPlanningOn }: TProfileAccess) => [
  ...PROFILE_VIEWER_TAB,
  ...(isAuthorized && isOwn && isPlanningOn ? PROFILE_PLAN_TAB : []),
  ...(isAuthorized ? PROFILE_ADMINS_TAB : []),
];

/** The tabs of the page that's open now. */
export const useProfileTabs = (isAuthorized: boolean) => {
  const { workspaceSlug, userId } = useParams();
  const { data: reader } = useUser();
  const isPlanningOn = useIsModuleOn(workspaceSlug?.toString() ?? "", "planning");
  return getProfileTabs({ isAuthorized, isOwn: reader?.id === userId, isPlanningOn });
};
