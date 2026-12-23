/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TApprovalDecided, TApprovalDecision, TApprovalScope } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showErrorToast } from "@/components/client-portal/team/helper";
import { ApproveUnmarked } from "@/components/week-review/approve-unmarked";
// hooks
import { useApprovals, useReloadApprovals } from "@/hooks/use-approvals";
import { getNearest, useFocusNext } from "@/hooks/use-focus-next";
// services
import { ApprovalsService } from "@/services/approvals.service";
// local imports
import { ApprovalRow } from "./approval-row";
import { DecideBar } from "./decide-bar";
import { SendBackDialog } from "./send-back-dialog";

const approvalsService = new ApprovalsService();

const PAGE = 50;

type Props = {
  workspaceSlug: string;
  scope: TApprovalScope;
  canView: boolean;
  /** Shown when nothing waits. */
  empty: ReactNode;
};

const getTitleId = (id: string) => `approval-${id}`;

const isDecided = (answer: unknown): answer is TApprovalDecided =>
  typeof answer === "object" && answer !== null && "failed" in answer && Array.isArray(answer.failed);

/** Requests that wait for a yes, the oldest first. One at a time, or many at once. */
export function ApprovalsList(props: Props) {
  const { workspaceSlug, scope, canView, empty } = props;
  // states
  const [limit, setLimit] = useState(PAGE);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState<{ ids: string[]; state: TApprovalDecision } | undefined>();
  const [toSendBack, setToSendBack] = useState<string[]>([]);
  // hooks
  const { data, error, isValidating, mutate } = useApprovals(workspaceSlug, scope, limit, canView);
  const reload = useReloadApprovals();
  const focusNext = useFocusNext();
  const listId = useId();
  const { t } = useTranslation();

  if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;

  // derived values
  const { total, results } = data;
  const pickedIds = results.filter(({ id }) => picked.has(id)).map(({ id }) => id);

  /** What failed stays, so people can read why. The next load takes it away. */
  const settle = async (decided: string[], failed: Record<string, string>) => {
    setErrors(failed);
    await mutate(
      { total: total - decided.length, results: results.filter(({ id }) => !decided.includes(id)) },
      { revalidate: false }
    );
    void reload({ keepsList: Object.keys(failed).length > 0 });
  };

  const decide = async (ids: string[], state: TApprovalDecision, note?: string) => {
    setBusy({ ids, state });
    // What changed since it was shown stays for another look
    const versions = Object.fromEntries(
      results.filter(({ id, version }) => version && ids.includes(id)).map(({ id, version }) => [id, version])
    );
    try {
      // With nothing decided at all the same answer comes as an error
      const { decided, failed } = await approvalsService
        .decide(workspaceSlug, ids, state, note, versions)
        .catch((answer) => {
          if (isDecided(answer)) return answer;
          throw answer;
        });
      setToSendBack([]);
      setPicked(new Set());
      await settle(decided, Object.fromEntries(failed.map((row) => [row.id, row.error])));
      if (decided.length > 0)
        setToast({
          type: "success",
          title: t(state === "approved" ? "approvals.approved" : "approvals.sent_back", { count: decided.length }),
        });
      if (failed.length > 0)
        setToast({
          type: "error",
          title: t("approvals.not_decided", { count: failed.length }),
          message: failed.length === 1 ? failed[0]?.error : t("approvals.not_decided_hint"),
        });
      // The pressed button left with its row. The request that takes its place is next
      const order = results.map(({ id }) => id);
      focusNext([...getNearest(order, order.find((id) => ids.includes(id)) ?? "").map(getTitleId), listId]);
    } catch (decideError) {
      showErrorToast(t("approvals.not_saved"), decideError, t("client_portal.common.try_again"));
    } finally {
      setBusy(undefined);
    }
  };

  const pick = (id: string, isPicked: boolean) =>
    setPicked(new Set(isPicked ? [...pickedIds, id] : pickedIds.filter((other) => other !== id)));

  return (
    <div id={listId} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      {results.length === 0 ? (
        empty
      ) : (
        <>
          <span className="self-start empty:hidden">
            <ApproveUnmarked
              workspaceSlug={workspaceSlug}
              approvals={results}
              isDisabled={Boolean(busy)}
              onDone={settle}
            />
          </span>
          {results.length > 1 && (
            <div className="px-2">
              <Checkbox
                label={t("approvals.pick_all")}
                checked={pickedIds.length === results.length}
                indeterminate={pickedIds.length > 0 && pickedIds.length < results.length}
                disabled={Boolean(busy)}
                onCheckedChange={(checked) => setPicked(new Set(checked ? results.map(({ id }) => id) : []))}
              />
            </div>
          )}
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {results.map((approval) => (
              <ApprovalRow
                key={approval.id}
                approval={approval}
                titleId={getTitleId(approval.id)}
                isPicked={picked.has(approval.id)}
                busy={busy?.ids.length === 1 && busy.ids[0] === approval.id ? busy.state : undefined}
                isDisabled={Boolean(busy)}
                error={errors[approval.id]}
                showsWaitsFor={scope === "all"}
                onPick={(isPicked) => pick(approval.id, isPicked)}
                onApprove={() => void decide([approval.id], "approved")}
                onSendBack={() => setToSendBack([approval.id])}
              />
            ))}
          </ul>
          {total > results.length && (
            <span className="self-start">
              <Button
                variant="secondary"
                size="lg"
                stretch="auto"
                label={t("time.report.show_more")}
                loading={isValidating}
                onClick={() => setLimit(limit + PAGE)}
              />
            </span>
          )}
          {pickedIds.length > 0 && (
            <DecideBar
              workspaceSlug={workspaceSlug}
              count={pickedIds.length}
              busy={busy?.state}
              onClear={() => setPicked(new Set())}
              onApprove={() => void decide(pickedIds, "approved")}
              onSendBack={() => setToSendBack(pickedIds)}
            />
          )}
        </>
      )}
      <SendBackDialog
        isOpen={toSendBack.length > 0}
        count={toSendBack.length}
        onClose={() => setToSendBack([])}
        onSend={(note) => decide(toSendBack, "sent_back", note)}
      />
    </div>
  );
}
