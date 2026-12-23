/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { useTranslation } from "@plane/i18n";
// local imports
import { isClock } from "../content";
import { ConditionsEditor } from "./conditions-editor";
import { useRuleEditor } from "./editor-context";
import { PartCard } from "./part-card";

/** What has to be true. A rule on the clock has its own filter, so it only shows up there when it was used before. */
export const IfCard = observer(function IfCard() {
  // hooks
  const { t } = useTranslation();
  const { content, change, offer, about } = useRuleEditor();

  if (isClock(content.trigger) && !content.conditions.items.length) return null;

  return (
    <PartCard
      part="if"
      title={t("automation_rules.if_card.title")}
      description={t(`automation_rules.if_card.${content.trigger.key ? "description" : "start_first"}`)}
    >
      {content.trigger.key && (
        <ConditionsEditor
          part="if"
          group={content.conditions}
          fields={offer?.fields ?? []}
          about={about}
          addLabel={t("automation_rules.if_card.add")}
          onChange={(conditions) => change({ ...content, conditions })}
        />
      )}
    </PartCard>
  );
});
