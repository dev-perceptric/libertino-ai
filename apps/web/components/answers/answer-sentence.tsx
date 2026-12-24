/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TAnswer } from "@plane/types";
// local imports
import { useAnswerTexts } from "./helper";

/** The answer in one sentence, and below it what someone has to know to read it right. */
export function AnswerSentence({ answer }: { answer: TAnswer }) {
  // hooks
  const { t } = useTranslation();
  const { getSentence, getNote } = useAnswerTexts();
  // derived values
  const { sentence, notes, is_now: isNow } = answer;

  return (
    <div className="flex flex-col gap-2">
      <p className="max-w-3xl text-h4-medium text-balance break-words text-primary">{getSentence(sentence)}</p>
      {isNow && <p className="text-body-sm-regular text-tertiary">{t("answers.note.now")}</p>}
      {notes.length > 0 && (
        <ul className="flex flex-col gap-1">
          {notes.map((note) => {
            const { text, action } = getNote(note);
            return (
              <li key={note.key} className="text-body-sm-regular text-secondary">
                {text}{" "}
                {note.url && (
                  <Link
                    href={note.url}
                    className="rounded-xs text-accent-primary underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
                  >
                    {action}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
