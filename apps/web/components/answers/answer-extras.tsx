/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TAnswer } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useMoney } from "@/components/budgets/helper";

const AGES = ["not_late", "up_to_30", "31_to_60", "more_than_60"] as const;

/** Unpaid money by how late it is, one line of numbers for each currency. */
export function AnswerAges({ ages }: { ages: NonNullable<TAnswer["ages"]> }) {
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  if (!ages.length) return null;

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-body-md-medium text-primary">{t("answers.ages.title")}</h2>
      {ages.map(({ currency, ...sums }) => (
        <dl
          key={currency}
          className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-subtle bg-layer-3 lg:grid-cols-4"
        >
          {AGES.map((key) => (
            <div key={key} className="flex flex-col gap-1 bg-surface-1 p-3">
              <dt className="text-body-xs-regular text-tertiary">{t(`answers.ages.${key}`)}</dt>
              <dd
                className={cn(
                  "text-body-md-medium tabular-nums",
                  Number(sums[key]) ? "text-primary" : "text-tertiary",
                  key === "more_than_60" && Number(sums[key]) && "text-danger-primary"
                )}
              >
                {formatMoney(sums[key], currency)}
              </dd>
            </div>
          ))}
        </dl>
      ))}
    </section>
  );
}

/** What else happened for a client: what waits for their review and which milestones were reached. */
export function AnswerThings({ title, things }: { title: string; things: TAnswer["reviews"] }) {
  if (!things?.length) return null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-body-md-medium text-primary">{title}</h2>
      <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">
        {things.map(({ id, name, project, url }) => (
          <li key={id} className="flex flex-col gap-0.5 py-2.5">
            {url ? (
              <Link
                href={url}
                className="self-start rounded-xs text-body-sm-medium break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
              >
                {name}
              </Link>
            ) : (
              <span className="text-body-sm-medium break-words text-primary">{name}</span>
            )}
            {project && <span className="text-body-xs-regular text-tertiary">{project}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
