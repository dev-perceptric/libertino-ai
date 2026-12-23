/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TRuleFieldChange, TRuleMessage, TRuleNote } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import { describeChange, describeStepNote } from "./notes";
import { useRuleThings } from "./rule-things";
import { asWord } from "./words";

/** Everyone gets the same text most of the time, so a few are enough to show. */
const SHOWN_MESSAGES = 1;

/** Notes and changes of a step, one line each. */
export function StepLines(props: { notes: TRuleNote[]; changes: TRuleFieldChange[]; isWarning?: boolean }) {
  const { notes, changes, isWarning } = props;
  // hooks
  const { t } = useTranslation();
  const { writer } = useRuleThings();

  if (!notes.length && !changes.length) return null;

  return (
    <ul className="flex flex-col gap-1 text-body-xs-regular text-secondary">
      {changes.map((change) => (
        <li key={change.field} className="break-words">
          {describeChange(t, writer, change)}
        </li>
      ))}
      {notes.map((note) => (
        <li key={note.code} className={cn("break-words", { "text-warning-primary": isWarning })}>
          {describeStepNote(t, writer, note)}
        </li>
      ))}
    </ul>
  );
}

/** Messages to the team take their first line as the subject, so showing it would say everything twice. */
const WITH_SUBJECT = "email_client";

/** A message as it would read, with everyone who gets it. */
export function MessagePreview(props: { messages: TRuleMessage[]; step: string }) {
  const { messages, step } = props;
  // hooks
  const { t } = useTranslation();
  const { writer } = useRuleThings();

  if (!messages.length) return null;

  // People with the same text share one preview
  const texts = [...new Set(messages.map(({ subject, text }) => JSON.stringify([subject, text])))].map((key) =>
    messages.filter(({ subject, text }) => JSON.stringify([subject, text]) === key)
  );
  const hidden = texts.slice(SHOWN_MESSAGES).reduce((total, group) => total + group.length, 0);

  return (
    <div className="flex flex-col gap-2">
      {texts.slice(0, SHOWN_MESSAGES).map((group) => {
        const [message] = group;
        if (!message) return null;
        // A comment for the team is for nobody in particular
        const names = group.map(({ to }) => to).filter(Boolean);
        return (
          <div key={message.to} className="flex flex-col gap-2 rounded-md border border-subtle bg-layer-2 p-3">
            <p className="text-caption-md-regular text-tertiary">
              {names.length
                ? t("automation_rules.preview.to", { names: writer.list(names) })
                : t("automation_rules.preview.for_team")}
            </p>
            {step === WITH_SUBJECT && <p className="text-body-xs-medium break-words text-primary">{message.subject}</p>}
            <p className="text-body-xs-regular break-words whitespace-pre-wrap text-primary">{message.text}</p>
            {Boolean(message.left_out.length) && (
              <p className="text-caption-md-regular break-words text-warning-primary">
                {t("automation_rules.preview.left_out", { words: writer.list(message.left_out.map(asWord)) })}
              </p>
            )}
          </div>
        );
      })}
      {Boolean(hidden) && (
        <p className="text-caption-md-regular text-tertiary">
          {t("automation_rules.preview.more_people", { count: hidden })}
        </p>
      )}
    </div>
  );
}
