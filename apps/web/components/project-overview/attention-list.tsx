/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ComponentProps } from "react";
import { useState } from "react";
import Link from "next/link";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { MailOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProjectAttentionItem, TProjectOverview } from "@plane/types";
// components
import { dayOf, showTimeError } from "@/components/time-tracking/helper";
import { TimerButton } from "@/components/time-tracking/timer-button";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { daysUntil, useDates } from "./helper";

const clientsService = new ClientsService();

const VARIANTS: Record<TProjectAttentionItem["kind"], ComponentProps<typeof Badge>["variant"]> = {
  waiting: "warning",
  late: "danger",
  due: "neutral",
};

type Props = {
  workspaceSlug: string;
  projectId: string;
  overview: TProjectOverview;
  onChanged: () => void;
};

function AttentionRow(props: Omit<Props, "overview"> & { item: TProjectAttentionItem }) {
  const { workspaceSlug, projectId, item, onChanged } = props;
  // states
  const [isReminding, setIsReminding] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { formatWeekday } = useDates();

  const getLabel = () => {
    if (item.kind === "waiting")
      return t("project_overview.attention.waiting", { count: item.sent_at ? -daysUntil(dayOf(item.sent_at)) : 0 });
    const days = item.due_date ? daysUntil(item.due_date) : 0;
    if (days < 0) return t("project_overview.deadline.days_late", { count: -days });
    if (days === 0) return t("project_overview.attention.due_today");
    return t("project_overview.attention.due_on", { day: formatWeekday(item.due_date ?? "") });
  };

  const handleRemind = async () => {
    if (!item.round_id) return;
    setIsReminding(true);
    try {
      await clientsService.remindReview(workspaceSlug, projectId, item.issue_id, item.round_id);
      setToast({
        type: "success",
        title: t("project_overview.attention.reminder_sent"),
        message: t("project_overview.attention.reminder_sent_message"),
      });
    } catch (error) {
      showTimeError(t("project_overview.attention.reminder_failed"), error, t("client_portal.common.try_again"));
    } finally {
      setIsReminding(false);
      onChanged();
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
      <Link
        href={`/${workspaceSlug}/browse/${item.key}/`}
        className="flex min-w-0 flex-1 basis-60 items-baseline gap-2.5 hover:underline"
      >
        <span className="shrink-0 text-caption-md-regular text-tertiary">{item.key}</span>
        <span className="truncate text-body-xs-medium text-primary">{item.name}</span>
      </Link>
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
        <Badge variant={VARIANTS[item.kind]} size="sm" label={getLabel()} />
        {item.kind !== "waiting" ? (
          <TimerButton workspaceSlug={workspaceSlug} projectId={projectId} issueId={item.issue_id} />
        ) : (
          (item.can_remind || item.is_reminded) && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              icon={<Icon icon={MailOutline} />}
              label={t(item.is_reminded ? "project_overview.attention.reminded" : "project_overview.attention.remind")}
              disabled={item.is_reminded}
              loading={isReminding}
              onClick={() => void handleRemind()}
            />
          )
        )}
      </div>
    </li>
  );
}

/** Reviews the client hasn't answered, late work and work that's due this week. */
export function AttentionList(props: Props) {
  const { workspaceSlug, projectId, overview, onChanged } = props;
  const { t } = useTranslation();
  const more = overview.attention_count - overview.attention.length;

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-body-sm-semibold text-primary">{t("project_overview.attention.title")}</h2>
      {overview.attention.length > 0 ? (
        <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
          {overview.attention.map((item) => (
            <AttentionRow
              key={item.issue_id}
              workspaceSlug={workspaceSlug}
              projectId={projectId}
              item={item}
              onChanged={onChanged}
            />
          ))}
        </ul>
      ) : (
        <div className="flex flex-col gap-0.5 rounded-lg border border-subtle px-4 py-3.5">
          <p className="text-body-xs-medium text-primary">{t("project_overview.attention.empty")}</p>
          <p className="text-body-xs-regular text-tertiary">{t("project_overview.attention.empty_description")}</p>
        </div>
      )}
      {more > 0 && (
        <span className="self-start">
          <AnchorButton
            variant="secondary"
            size="sm"
            label={t("project_overview.attention.more", { count: more })}
            render={<Link href={`/${workspaceSlug}/projects/${projectId}/issues`} />}
          />
        </span>
      )}
    </section>
  );
}
