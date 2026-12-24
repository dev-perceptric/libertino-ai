/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import type { TWizardError, TWizardStep } from "@plane/blocks/wizard";
import { Wizard, WizardTextArea } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TProposal, TProposalMissing, TProposalProblem } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { StepGroup } from "@/components/project-templates/step-fields";
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { proposalService, useProposal } from "@/hooks/use-proposals";
// local imports
import { MissingList } from "../editor/editor-side";
import { getMissingLinks, useCopyLink, useNames } from "../helper";

const VALID_DAYS = 30;
/** The server takes a day up to a year from now. */
const MOST_DAYS = 365;
const MAX_MESSAGE = 5000;

const inDays = (count: number): Date => {
  const day = new Date();
  day.setDate(day.getDate() + count);
  return day;
};

/** What someone filled in. Anything that's missing is still what we suggested. */
type TAnswers = { contactIds?: readonly string[]; message?: string; validUntil?: string };

type Props = {
  workspaceSlug: string;
  proposalId: string;
  /** Their page, for someone who may not approve yet. Not for people who can't open it */
  peoplePath?: string;
  isOpen: boolean;
  onClose: () => void;
  /** After the last screen */
  onDone: () => void;
  /** Once it's off the screen, so the focus can go somewhere */
  onClosed?: () => void;
};

/** Who gets it, with what message, and for how long it holds. */
export const SendWizard = observer(function SendWizard(props: Props) {
  const { workspaceSlug, proposalId, peoplePath, isOpen, onClose, onDone, onClosed } = props;
  // states
  const [answers, setAnswers] = useState<TAnswers>({});
  const [sent, setSent] = useState<TProposal | undefined>();
  // What someone else changed on the deal while this was open
  const [missing, setMissing] = useState<TProposalMissing[]>([]);
  // store hooks
  const { data: profile } = useUserProfile();
  // hooks
  const { data: proposal, error, mutate, show } = useProposal(workspaceSlug, proposalId, true);
  const copyLink = useCopyLink();
  const formatNames = useNames();
  const { t } = useTranslation();
  // derived values
  const contacts = proposal?.contacts ?? [];
  const contactIds =
    answers.contactIds ?? contacts.filter(({ is_main, can_approve }) => is_main && can_approve).map(({ id }) => id);
  const message = answers.message ?? proposal?.message ?? "";
  const validUntil = answers.validUntil ?? toPayloadDate(inDays(VALID_DAYS));
  const change = (data: TAnswers): void => setAnswers((current) => ({ ...current, ...data }));

  const handleSubmit = async (): Promise<TWizardError | undefined> => {
    if (!proposal) return { message: t("client_portal.common.try_again") };
    setMissing([]);
    try {
      const answer = await proposalService.send(workspaceSlug, proposalId, {
        revision: proposal.revision,
        contact_ids: [...contactIds],
        message: message.trim(),
        valid_until: validUntil,
      });
      setSent(answer);
      show(answer);
      return undefined;
    } catch (problem) {
      const { error: text, field, missing: found } = (problem ?? {}) as TProposalProblem;
      if (found?.length) {
        setMissing(found);
        // The list on the page behind this follows
        void mutate();
        return { message: t("proposals.editor.missing_count", { count: found.length }), stepId: "valid_until" };
      }
      return { message: text ?? t("client_portal.common.try_again"), stepId: field };
    }
  };

  const close = (): void => (sent ? onDone() : onClose());

  const steps: TWizardStep[] = [
    {
      // The names are those of the server, so an error finds its question
      id: "contact_ids",
      title: t("proposals.send.who"),
      description: t("proposals.send.who_text"),
      isBusy: !proposal,
      validate: () => (contactIds.length ? undefined : t("proposals.send.who_missing")),
      content: proposal ? (
        <StepGroup className="flex flex-col gap-3">
          {contacts.map(({ id, name, email, can_approve }) => (
            <CheckboxField
              key={id}
              size="lg"
              label={name || email}
              description={can_approve ? name && email : t("proposals.send.cannot_approve")}
              disabled={!can_approve}
              checked={contactIds.includes(id)}
              onCheckedChange={(checked) =>
                change({ contactIds: checked ? [...contactIds, id] : contactIds.filter((one) => one !== id) })
              }
            />
          ))}
          {contacts.some(({ can_approve }) => !can_approve) && (
            <p className="text-body-sm-regular text-tertiary">
              {t("proposals.send.cannot_approve_hint")}{" "}
              {peoplePath && (
                <Link
                  href={peoplePath}
                  className="rounded-xs text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
                >
                  {t("proposals.send.open_people")}
                </Link>
              )}
            </p>
          )}
        </StepGroup>
      ) : (
        <>{error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />}</>
      ),
    },
    {
      id: "message",
      title: t("proposals.send.message"),
      description: t("proposals.send.message_text"),
      canSkip: true,
      shortcut: "mod-enter",
      content: (
        <WizardTextArea
          value={message}
          maxLength={MAX_MESSAGE}
          placeholder={t("proposals.send.message_placeholder")}
          onChange={(text) => change({ message: text })}
        />
      ),
    },
    {
      id: "valid_until",
      title: t("proposals.send.until"),
      description: t("proposals.send.until_text"),
      validate: () => (validUntil ? undefined : t("proposals.send.until_missing")),
      content: (
        <StepGroup className="flex flex-col items-start gap-4">
          <DateSelect
            variant="select-md"
            className="w-full max-w-80"
            value={parseDay(validUntil)}
            onChange={(day) => day && change({ validUntil: toPayloadDate(day) })}
            minDate={new Date()}
            maxDate={inDays(MOST_DAYS)}
            weekStartsOn={profile?.start_of_the_week}
            icon={<CalendarOutline />}
          />
          {proposal && missing.length > 0 && (
            <MissingList
              missing={missing}
              links={{
                ...getMissingLinks(workspaceSlug, { id: proposal.deal_id, client: { id: "", can_open: false } }),
                contact: peoplePath,
                approver: peoplePath,
              }}
              onLeave={onClose}
            />
          )}
        </StepGroup>
      ),
    },
  ];
  const url = sent?.link?.url;

  return (
    <Wizard
      isOpen={isOpen}
      title={t("proposals.send.title", { title: proposal?.title ?? "" })}
      steps={steps}
      submitLabel={t("proposals.send.submit")}
      onSubmit={handleSubmit}
      onClose={close}
      onClosed={() => {
        setAnswers({});
        setSent(undefined);
        setMissing([]);
        onClosed?.();
      }}
      hasChanges={Object.keys(answers).length > 0}
      done={{
        title: t("proposals.send.done", { names: formatNames(sent?.recipients ?? []) }),
        description: t("proposals.send.done_text"),
        primaryAction: { label: t("proposals.send.back"), onClick: onDone },
        ...(url && {
          secondaryAction: { label: t("proposals.send.copy_link"), onClick: () => void copyLink(url) },
        }),
      }}
    />
  );
});
