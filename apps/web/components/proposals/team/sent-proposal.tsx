/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  CheckDoneOutline,
  CopyOutline,
  DownloadOutline,
  LinkOutline,
  MoreHorizontalOutline,
  RefreshOutline,
  UserPlusOutline,
} from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProposal, TProposalRecipient } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { dayOf } from "@/components/time-tracking/helper";
// hooks
import { keepFocus } from "@/hooks/keep-focus";
import { isMailLate, proposalService } from "@/hooks/use-proposals";
// local imports
import {
  getProposalPath,
  useCopyLink,
  useMoment,
  useNames,
  useNewVersion,
  useProposalPdf,
  useProposalProblem,
  useProposalTotal,
  useVersionName,
} from "../helper";
import { AddRecipientDialog } from "./add-recipient-dialog";
import { AnswerFacts } from "./answer-facts";
import type { TLinkChange } from "./link-dialog";
import { LinkDialog } from "./link-dialog";
import { RecordYesDialog } from "./record-yes-dialog";
import { ProposalStateBadge } from "./state-badge";

const CARD = "flex flex-col gap-4 rounded-lg border border-subtle bg-surface-1 p-4 sm:p-5";

/** Something to know, with what to do about it. */
function Notice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md bg-layer-1 px-3 py-2.5">
      <p className="min-w-0 text-body-sm-regular break-words text-primary">{children}</p>
      {action}
    </div>
  );
}

type THeadProps = { workspaceSlug: string; proposal: TProposal; title: string };

export function CardHead({ workspaceSlug, proposal, title }: THeadProps) {
  // hooks
  const formatTotal = useProposalTotal();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="min-w-0 text-body-md-semibold break-words text-primary">
          <Link
            href={getProposalPath(workspaceSlug, proposal.deal_id, proposal.id)}
            className="rounded-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {title}
          </Link>
        </h3>
        <ProposalStateBadge state={proposal.state} />
      </div>
      <p className="text-body-sm-regular break-words text-secondary tabular-nums">
        {[proposal.title, formatTotal(proposal, proposal.total)].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}

type Props = {
  workspaceSlug: string;
  proposal: TProposal;
  /** The deal is open and has no draft yet */
  canMakeNew: boolean;
  /** Puts the answer of a change on the page */
  show: (proposal: TProposal) => void;
};

/** The newest version that went out: who has it, what they said, and what someone can do now. */
export function SentProposal({ workspaceSlug, proposal, canMakeNew, show }: Props) {
  const { id, state, can_edit: canEdit, link, recipients, valid_until: validUntil } = proposal;
  // states
  const [busy, setBusy] = useState<string | undefined>();
  const [dialog, setDialog] = useState<"add" | "record" | TLinkChange | undefined>();
  // refs
  const actionsRef = useRef<HTMLSpanElement>(null);
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoment = useMoment();
  const formatNames = useNames();
  const formatTotal = useProposalTotal();
  const getVersionName = useVersionName();
  const copyLink = useCopyLink();
  const showProblem = useProposalProblem();
  const pdf = useProposalPdf(proposal, () => proposalService.pdf(workspaceSlug, id));
  const newVersion = useNewVersion(workspaceSlug, proposal.deal_id);
  // derived values
  const isWaiting = state === "sent";
  const isLinkOff = link?.is_on === false;
  const canRemindFrom = proposal.can_remind_from;
  const canRemind = isWaiting && !isLinkOff && canRemindFrom !== null && new Date(canRemindFrom) <= new Date();
  const late = isWaiting ? recipients.filter(isMailLate) : [];
  // Someone can call after the last day too
  const canRecord = canEdit && (isWaiting || state === "expired");
  const close = (): void => setDialog(undefined);

  const run = async (name: string, change: () => Promise<TProposal>, done: string): Promise<void> => {
    setBusy(name);
    try {
      show(await change());
      // The button can be gone with what it was for. The one with more actions is always there
      keepFocus(() => actionsRef.current?.querySelector("button"));
      setToast({ type: "success", title: done });
    } catch (problem) {
      showProblem(problem);
    }
    setBusy(undefined);
  };

  const switchOn = (): Promise<void> =>
    run("on", () => proposalService.switchLink(workspaceSlug, id, true), t("proposals.link.is_on"));

  const sendAgain = ({ id: recipientId }: TProposalRecipient): Promise<void> =>
    run(
      recipientId,
      () => proposalService.emailAgain(workspaceSlug, id, recipientId),
      t("proposals.team.mail_again_done")
    );

  const newVersionButton = canEdit && canMakeNew && (
    <Button
      variant="secondary"
      size="md"
      stretch="auto"
      label={t("proposals.team.new_version")}
      loading={newVersion.isMaking}
      onClick={() => void newVersion.make()}
    />
  );

  const renderNotices = () => (
    <div className="flex flex-col gap-2 empty:hidden">
      {late.map((recipient) => (
        <Notice
          key={recipient.id}
          action={
            canEdit && (
              <Button
                variant="secondary"
                size="sm"
                stretch="auto"
                label={t("proposals.team.mail_again")}
                loading={busy === recipient.id}
                onClick={() => void sendAgain(recipient)}
              />
            )
          }
        >
          {t("proposals.team.mail_late", { name: recipient.name || recipient.email })}
        </Notice>
      ))}
      {isWaiting && isLinkOff && (
        <Notice
          action={
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("proposals.link.on")}
              loading={busy === "on"}
              onClick={() => void switchOn()}
            />
          }
        >
          {t("proposals.team.link_is_off")}
        </Notice>
      )}
      {proposal.has_changed && proposal.deal_total !== null && (
        <Notice action={newVersionButton}>
          {proposal.deal_total === proposal.total
            ? t("proposals.team.services_changed")
            : t("proposals.team.deal_changed", {
                shown: formatTotal(proposal, proposal.total),
                now: formatTotal(proposal, proposal.deal_total),
              })}
        </Notice>
      )}
      {state === "expired" && validUntil && (
        <Notice action={newVersionButton}>{t("proposals.team.ended", { date: formatDay(validUntil) })}</Notice>
      )}
      {state === "closed" && <Notice>{t("proposals.team.closed")}</Notice>}
    </div>
  );

  const renderSent = () => (
    <div className="flex flex-col gap-0.5 text-body-sm-regular break-words text-secondary">
      {proposal.sent_at && (
        <p>
          {t("proposals.team.sent_to", {
            date: formatDay(dayOf(proposal.sent_at), true),
            names: formatNames(recipients),
          })}
        </p>
      )}
      {/* Someone can answer before the page counts as opened, or on the phone */}
      {(proposal.first_opened_at || isWaiting) && (
        <p>
          {proposal.first_opened_at
            ? t("proposals.team.first_opened", { date: formatDay(dayOf(proposal.first_opened_at), true) })
            : t("proposals.team.not_opened")}
        </p>
      )}
      {isWaiting && validUntil && <p>{t("proposals.team.valid_until", { date: formatDay(validUntil) })}</p>}
      {canEdit && isWaiting && !isLinkOff && !canRemind && canRemindFrom && (
        <p className="text-tertiary">{t("proposals.team.remind_from", { date: formatMoment(canRemindFrom) })}</p>
      )}
    </div>
  );

  const renderActions = () => (
    <>
      {canEdit && canRemind && (
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("proposals.team.remind")}
          loading={busy === "remind"}
          onClick={() =>
            void run("remind", () => proposalService.remind(workspaceSlug, id), t("proposals.team.reminded"))
          }
        />
      )}
      {link?.is_on && isWaiting && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={CopyOutline} />}
          label={t("proposals.send.copy_link")}
          onClick={() => void copyLink(link.url)}
        />
      )}
      <Menu>
        <span ref={actionsRef}>
          <MenuTrigger
            render={
              <IconButton
                variant="ghost"
                size="md"
                aria-label={t("aria_labels.common.more_actions")}
                loading={pdf.isLoading}
                icon={<Icon icon={MoreHorizontalOutline} />}
              />
            }
          />
        </span>
        <MenuContent side="bottom" align="start">
          {canRecord && (
            <MenuItem
              icon={<Icon icon={CheckDoneOutline} />}
              label={t("proposals.record.action")}
              onClick={() => setDialog("record")}
            />
          )}
          {canEdit && isWaiting && !isLinkOff && (
            <MenuItem
              icon={<Icon icon={UserPlusOutline} />}
              label={t("proposals.team.add_someone")}
              onClick={() => setDialog("add")}
            />
          )}
          {link && (
            <>
              <MenuItem
                icon={<Icon icon={RefreshOutline} />}
                label={t("proposals.link.renew")}
                onClick={() => setDialog("renew")}
              />
              <MenuItem
                icon={<Icon icon={LinkOutline} />}
                label={t(link.is_on ? "proposals.link.off" : "proposals.link.on")}
                onClick={() => (link.is_on ? setDialog("off") : void switchOn())}
              />
            </>
          )}
          <MenuItem
            icon={<Icon icon={DownloadOutline} />}
            label={t("proposals.team.download")}
            onClick={() => void pdf.download()}
          />
        </MenuContent>
      </Menu>
    </>
  );

  return (
    <section aria-label={getVersionName(proposal)} className={CARD}>
      <CardHead workspaceSlug={workspaceSlug} proposal={proposal} title={getVersionName(proposal)} />
      {renderSent()}
      {renderNotices()}
      <AnswerFacts workspaceSlug={workspaceSlug} proposal={proposal}>
        {/* After a no or a request for changes, the next step is another version */}
        {(state === "declined" || state === "changes") && newVersionButton}
        {renderActions()}
      </AnswerFacts>
      {!proposal.answer && <div className="flex flex-wrap items-center gap-2">{renderActions()}</div>}
      <LinkDialog
        workspaceSlug={workspaceSlug}
        proposalId={id}
        change={dialog === "renew" || dialog === "off" ? dialog : undefined}
        onChanged={show}
        onClose={close}
      />
      <AddRecipientDialog
        workspaceSlug={workspaceSlug}
        proposal={proposal}
        isOpen={dialog === "add"}
        onAdded={show}
        onClose={close}
      />
      <RecordYesDialog
        workspaceSlug={workspaceSlug}
        proposal={proposal}
        isOpen={dialog === "record"}
        onRecorded={show}
        onClose={close}
      />
    </section>
  );
}
