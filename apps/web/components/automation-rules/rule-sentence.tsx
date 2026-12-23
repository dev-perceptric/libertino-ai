/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TRuleContent } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import type { TRuleWriter } from "./sentence";

type Props = {
  content: Pick<TRuleContent, "trigger" | "conditions" | "actions">;
  writer: TRuleWriter;
  /** What the rule is about, for fields that are called something else there */
  about?: string;
  /** Says what's still to be picked, while someone is making the rule. */
  isDraft?: boolean;
  className?: string;
};

/** A rule as it reads: when, if and then, each on its own line. */
export function RuleSentence(props: Props) {
  const { content, writer, about, isDraft, className } = props;
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const { when, each, conditions, actions } = writer.sentence(content, about);
  const noActions = isDraft ? [t("automation_rules.sentence.no_then")] : [];
  const lines = [
    { key: "when", texts: [when] },
    { key: "for", texts: each ? [each] : [] },
    { key: "if", texts: conditions ? [conditions] : [] },
    { key: "then", texts: actions.length ? actions : noActions },
  ].filter((line) => line.texts.length);

  return (
    <dl
      className={cn("grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-body-xs-regular", className)}
    >
      {lines.map(({ key, texts }) => (
        <div key={key} className="contents">
          <dt className="text-tertiary">{t(`automation_rules.sentence.${key}`)}</dt>
          <dd className="flex min-w-0 flex-col gap-1 break-words text-primary">
            {texts.map((text, index) => (
              // Steps can read the same, and they never move on their own here
              // eslint-disable-next-line react/no-array-index-key
              <span key={index}>{text}</span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}
