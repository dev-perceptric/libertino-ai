/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeOffAway } from "@plane/types";
// components
import { PersonLabel } from "@/components/common/person-label";
// hooks
import { isAwayOn, useAway } from "@/hooks/use-time-off";
// local imports
import { useAwayText } from "./away-hint";
import { useDays, useKindName } from "./helper";

const SHOWN = 5;

const isNews = (row: TTimeOffAway) => row.state !== "waiting";

function AwayGroup(props: {
  title: string;
  rows: TTimeOffAway[];
  href: string;
  getText: (row: TTimeOffAway) => string;
}) {
  const { title, rows, href, getText } = props;
  // hooks
  const { t } = useTranslation();
  if (rows.length === 0) return null;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-body-xs-medium text-tertiary">{title}</h3>
      <ul className="flex flex-col gap-2">
        {rows.slice(0, SHOWN).map((row) => (
          <li
            key={`${row.person.id}-${row.first_day}`}
            className="flex min-w-0 flex-wrap items-center gap-x-2 text-body-xs-regular text-tertiary"
          >
            <PersonLabel name={row.person.name} avatarUrl={row.person.avatar_url} />
            <span>{getText(row)}</span>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && (
        <Link
          href={href}
          className="self-start rounded-sm text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
        >
          {t("time_off.home.show_all", { count: rows.length })}
        </Link>
      )}
    </div>
  );
}

/** Who isn't there today and in the next two weeks. Shows nothing while it loads, or when that fails. */
export function AwayList({ workspaceSlug }: { workspaceSlug: string }) {
  // hooks
  const { data } = useAway(workspaceSlug);
  const { t } = useTranslation();
  const getName = useKindName();
  const getAwayText = useAwayText();
  const { formatDays } = useDays();
  if (!data) return null;

  // derived values
  const { today, people } = data;
  const now = people.filter((row) => isAwayOn(row, today));
  const elsewhere = people.filter(
    (row) => !row.away && isNews(row) && row.first_day <= today && (row.last_day ?? today) >= today
  );
  const soon = people.filter((row) => row.away && isNews(row) && row.first_day > today);
  const href = `/${workspaceSlug}/time-off/?tab=team`;

  const renderPeople = (): ReactNode => {
    if (now.length + elsewhere.length + soon.length === 0)
      return <p className="text-body-xs-regular text-secondary">{t("time_off.home.nobody")}</p>;
    return (
      <div className="grid gap-5 sm:grid-cols-2">
        <AwayGroup
          title={t("time_off.home.today")}
          rows={now}
          href={href}
          getText={(row) => (row.back_on ? getAwayText(row) : "")}
        />
        <AwayGroup title={t("time_off.home.soon")} rows={soon} href={href} getText={formatDays} />
        <AwayGroup
          title={t("time_off.home.elsewhere")}
          rows={elsewhere}
          href={href}
          getText={(row) => getName(row.where ?? row.kind ?? { preset: "elsewhere", name: "" })}
        />
      </div>
    );
  };

  return (
    <section className="flex flex-col gap-3 py-4">
      <h2>
        <Link
          href={href}
          className="rounded-sm text-body-sm-semibold text-tertiary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
        >
          {t("time_off.home.title")}
        </Link>
      </h2>
      {renderPeople()}
    </section>
  );
}
