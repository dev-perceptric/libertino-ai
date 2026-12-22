/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TClientStatus } from "@plane/types";

type Props = {
  status: TClientStatus;
  /** The team waits for the client's answer; the client reads that the answer is theirs to give. */
  audience: "client" | "team";
};

const VARIANTS: Record<TClientStatus, React.ComponentProps<typeof Badge>["variant"]> = {
  received: "neutral",
  in_progress: "info",
  needs_review: "warning",
  done: "success",
  closed: "neutral",
};

export function ClientStatusBadge(props: Props) {
  const { status, audience } = props;
  // plane hooks
  const { t } = useTranslation();

  const label =
    status === "needs_review" && audience === "team"
      ? t("client_portal.status.waiting_for_client")
      : t(`client_portal.status.${status}`);

  return <Badge variant={VARIANTS[status]} size="sm" label={label} />;
}
