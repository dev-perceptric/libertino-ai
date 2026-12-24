/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail } from "@plane/types";
// components
import { BuildProgress } from "@/components/project-templates/build-progress";
// services
import { ProjectTemplatesService } from "@/services/project-templates.service";
// local imports
import { winWizard } from "../opener";

const templatesService = new ProjectTemplatesService();

const EVERY_SECOND = 1000;
const RUNNING: ReadonlySet<string> = new Set(["waiting", "working"]);

type Props = {
  workspaceSlug: string;
  deal: TDealDetail;
  jobId: string;
  /** The project is there, or the message was read. */
  onEnd: () => void;
};

/** Follows a project that's being built for a deal, for whoever started it and came back to its page. */
export function StartProgress(props: Props) {
  const { workspaceSlug, deal, jobId, onEnd } = props;
  // hooks
  const { data: build } = useSWR(`DEAL_BUILD_${jobId}`, () => templatesService.build(workspaceSlug, jobId), {
    refreshInterval: (latest) => (!latest || RUNNING.has(latest.state) ? EVERY_SECOND : 0),
  });
  const { t } = useTranslation();
  // derived values
  const isDone = build?.state === "done";

  useEffect(() => {
    if (isDone) onEnd();
  }, [isDone, onEnd]);

  if (build?.state === "failed")
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-subtle bg-layer-1 p-4">
        <span className="flex flex-col gap-0.5">
          <span className="text-body-sm-medium text-primary">
            {t(deal.state === "won" ? "deals.win.not_started" : "deals.win.failed")}
          </span>
          {build.error && <span className="text-body-sm-regular text-secondary">{build.error}</span>}
        </span>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.retry")}
          onClick={() => {
            onEnd();
            winWizard.open({ id: deal.id, name: deal.name, isWon: deal.state === "won" });
          }}
        />
      </div>
    );
  return (
    <div className="rounded-lg border border-subtle bg-layer-1 p-4">
      <BuildProgress name={deal.name} done={build?.done ?? 0} total={build?.total ?? 0} />
    </div>
  );
}
