/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ComponentProps } from "react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TProjectHealth } from "@plane/types";

const VARIANTS: Record<TProjectHealth, ComponentProps<typeof Badge>["variant"]> = {
  on_track: "success",
  at_risk: "warning",
  off_track: "danger",
};

export function HealthBadge(props: { health: TProjectHealth }) {
  const { health } = props;
  const { t } = useTranslation();
  return <Badge variant={VARIANTS[health]} size="sm" label={t(`project_overview.health.${health}`)} />;
}
