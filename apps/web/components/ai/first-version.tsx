/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { truncate } from "lodash-es";
import { observer } from "mobx-react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { AiStar1Outline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TAIUpdateDraft, TProjectHealth, TProjectOverview } from "@plane/types";
// components
import { HealthBadge } from "@/components/project-overview/health-badge";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useAI } from "@/hooks/use-ai";
// services
import { AIService } from "@/services/ai.service";
// local imports
import { AIErrorNote } from "./ai-error";
import { SourceLink } from "./source-link";
import { useQuestion } from "./use-question";

const aiService = new AIService();

type TOptions = {
  workspaceSlug: string;
  projectId: string;
  clients: TProjectOverview["clients"];
  /** Who's going to read the update now. Null is the team. */
  readerId: string | null;
  /** The text in the box when an answer arrives, which can be long after the question */
  readText: () => string;
  onText: (text: string, actionId: string) => void;
};

/** The first version of an update: what's in the box, what's waiting next to it, and who it was written for. */
export const useFirstVersion = (options: TOptions) => {
  const { workspaceSlug, projectId, clients, readerId, readText, onText } = options;
  // states
  const [used, setUsed] = useState<TAIUpdateDraft>();
  const [checkedFor, setCheckedFor] = useState<string>();
  // hooks
  const { question, ask, forget } = useQuestion<TAIUpdateDraft>();
  // derived values
  const nameOf = (id: string | null | undefined) => clients.find((client) => client.id === id)?.name ?? "";
  const latest = question.status === "answered" ? question.answer : undefined;
  // A client knows less than the team and nothing about other clients
  const isForOthers = !!used && !!readerId && used.company_id !== readerId && checkedFor !== readerId;

  const use = (draft: TAIUpdateDraft) => {
    setUsed(draft);
    setCheckedFor(undefined);
    onText(draft.text, draft.id);
  };

  const write = async () => {
    const draft = await ask(() =>
      aiService.updateDraft(workspaceSlug, { project_id: projectId, company_id: readerId, today: today() })
    );
    if (!draft) return;
    const text = readText();
    // Only an empty box or an untouched first version may change by itself
    if (!text.trim() || text === used?.text) use(draft);
  };

  return {
    question,
    /** Written, and next to the box because someone typed in the meantime */
    offered: latest && latest.id !== used?.id ? latest : undefined,
    suggestion: latest,
    isForOthers,
    reader: nameOf(readerId),
    writtenFor: nameOf(used?.company_id),
    write: () => void write(),
    use,
    dismiss: forget,
    markAsChecked: () => setCheckedFor(readerId ?? undefined),
    /** The box is empty, so nothing of it is left */
    clear: () => {
      setUsed(undefined);
      setCheckedFor(undefined);
    },
  };
};

type TFirstVersion = ReturnType<typeof useFirstVersion>;

type TButtonProps = { workspaceSlug: string; projectId: string; version: TFirstVersion };

/** Above the text: the button, who the text will be for, and what went wrong. */
export const FirstVersionButton = observer(function FirstVersionButton(props: TButtonProps) {
  const { workspaceSlug, projectId, version } = props;
  const { question, reader, write } = version;
  // hooks
  const { t } = useTranslation();
  const { can } = useAI(workspaceSlug);
  const isAsking = question.status === "asking";

  if (!can("updates", { projectId })) return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={AiStar1Outline} />}
          label={t("ai_assistant.first_version.button")}
          loading={isAsking}
          onClick={write}
        />
        <p aria-live="polite" className="min-w-0 flex-1 text-caption-md-regular text-tertiary">
          {isAsking && t("ai_assistant.common.takes_a_moment")}
          {!isAsking &&
            (reader
              ? t("ai_assistant.first_version.for_client", { client: reader })
              : t("ai_assistant.first_version.for_team"))}
        </p>
      </div>
      {question.status === "failed" && <AIErrorNote error={question.error} onRetry={write} />}
    </div>
  );
});

type TNotesProps = { version: TFirstVersion; health: TProjectHealth; onHealth: (health: TProjectHealth) => void };

/** Below the text: a version that didn't go into the box, and how the project seems to be going. */
export function FirstVersionNotes(props: TNotesProps) {
  const { version, health, onHealth } = props;
  const { offered, suggestion, use, dismiss } = version;
  // plane hooks
  const { t } = useTranslation();

  if (!suggestion) return null;

  return (
    <div className="flex flex-col gap-3">
      {offered && (
        <section className="flex flex-col gap-3 rounded-lg border border-subtle bg-layer-2 p-3">
          <p role="status" className="text-body-xs-medium text-primary">
            {t("ai_assistant.first_version.yours_stays")}
          </p>
          <p className="text-body-xs-regular break-words whitespace-pre-wrap text-secondary">{offered.text}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("ai_assistant.first_version.use_instead")}
              onClick={() => use(offered)}
            />
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t("ai_assistant.first_version.dismiss")}
              onClick={dismiss}
            />
          </div>
        </section>
      )}
      <section className="flex flex-col gap-2 rounded-lg border border-subtle p-3">
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-body-xs-medium text-primary">
            {t("ai_assistant.first_version.suggested")}
            <HealthBadge health={suggestion.health} />
          </div>
          {health === suggestion.health ? (
            <span className="text-caption-md-regular text-tertiary">{t("ai_assistant.first_version.chosen")}</span>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("ai_assistant.first_version.choose")}
              onClick={() => onHealth(suggestion.health)}
            />
          )}
        </div>
        {!!suggestion.reasons.length && (
          <ul className="flex flex-col gap-1">
            {suggestion.reasons.map(({ text, url, label }) => (
              <li key={text} className="text-body-xs-regular break-words text-secondary">
                {text} {url && <SourceLink url={url} label={label} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** A button cuts off what doesn't fit, and in some languages that's the part that says what it does. */
const MAX_NAME_IN_BUTTON = 20;

/** On a small screen the note can start below the edge, and it's why the button is off. */
const scrollToNote = (note: HTMLDivElement | null) => note?.scrollIntoView({ block: "nearest" });

/** The text was written for other readers. Posting waits until someone looked at that. */
export function OtherReadersNote(props: { version: TFirstVersion }) {
  const { version } = props;
  const { isForOthers, reader, writtenFor, question, write, markAsChecked } = version;
  // plane hooks
  const { t } = useTranslation();

  if (!isForOthers) return null;

  return (
    <div ref={scrollToNote}>
      <Banner
        placement="inline"
        variant="warning"
        title={
          writtenFor
            ? t("ai_assistant.first_version.written_for_client", { other: writtenFor, client: reader })
            : t("ai_assistant.first_version.written_for_team", { client: reader })
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("ai_assistant.first_version.write_again", {
                client: truncate(reader, { length: MAX_NAME_IN_BUTTON, omission: "\u2026" }),
              })}
              loading={question.status === "asking"}
              onClick={write}
            />
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("ai_assistant.first_version.checked")}
              onClick={markAsChecked}
            />
          </div>
        }
      />
    </div>
  );
}
