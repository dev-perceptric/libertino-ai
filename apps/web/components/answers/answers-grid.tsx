/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { ChevronRightOutline } from "@makeplane/propel/icons";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TAnswerGroup } from "@plane/types";
// components
import { LoadErrorRow } from "@/components/common/load-error-row";
// hooks
import { useQuestions } from "@/hooks/use-answers";
// local imports
import { getAnswerUrl } from "./helper";

const GROUPS: TAnswerGroup[] = ["money", "clients", "team"];

/** Questions people often have, one click away from their answer. */
export function AnswersGrid({ workspaceSlug }: { workspaceSlug: string }) {
  // hooks
  const { t } = useTranslation();
  const { data: questions, error, mutate } = useQuestions(workspaceSlug);

  if (!questions)
    return error ? (
      <LoadErrorRow title={t("answers.failed")} onRetry={() => void mutate()} />
    ) : (
      <Loader className="grid gap-6 md:grid-cols-3">
        {GROUPS.map((key) => (
          <Loader.Item key={key} height="172px" width="100%" />
        ))}
      </Loader>
    );

  const groups = GROUPS.map((key) => ({ key, own: questions.filter(({ group }) => group === key) })).filter(
    ({ own }) => own.length
  );
  if (!groups.length) return null;

  return (
    <section aria-label={t("answers.title")} className="grid gap-x-6 gap-y-5 md:grid-cols-3">
      {groups.map(({ key, own }) => (
        <div key={key} className="flex min-w-0 flex-col gap-2">
          <h2 className="text-body-sm-medium text-secondary">{t(`answers.group.${key}`)}</h2>
          <ul className="flex flex-col gap-2">
            {own.map((question) => (
              <li key={question.key}>
                <Link
                  href={getAnswerUrl(workspaceSlug, question.key)}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-subtle bg-surface-1 px-3 py-2.5 text-body-sm-regular text-primary outline-none hover:bg-layer-1 focus-visible:ring-2 focus-visible:ring-accent-strong"
                >
                  {t(`answers.question.${question.key}`)}
                  <ChevronRightOutline aria-hidden className="size-4 shrink-0 text-tertiary" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
