/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { useTranslation } from "@plane/i18n";
import type { TActivityValue, TTimelineEvent, TTimelineMove } from "@plane/types";
import { getFileURL } from "@plane/utils";
// components
import { useNumbers } from "@/components/budgets/helper";
import { useActivityValue } from "@/components/record-activity/helper";
// local imports
import { Moment } from "./moment";

const VERBS = [
  "created",
  "updated",
  "deleted",
  "started",
  "joined",
  "sent",
  "answered",
  "person_removed",
  "opened",
  "reminded",
  "accepted",
  "declined",
  "changes_asked",
  "closed",
] as const;

/** The fields that have a name here. Anything else only says that something changed. */
const FIELDS: ReadonlySet<string> = new Set([
  "name",
  "client",
  "owner",
  "kind",
  "months",
  "chance",
  "rough_value",
  "expected_close",
  "source",
  "main_contact",
  "people",
  "currency",
  "project",
  "starts_on",
  "ends_on",
  "po_number",
  "note",
  "state",
  "stage",
  "website",
  "monthly_hours",
  "email",
  "company_id",
  "job_title",
  "phone",
  "total",
]);

/** What a client does with a proposal. Nobody on the team did it, so there's no name with it. */
const BY_CLIENT: ReadonlySet<string> = new Set(["opened", "accepted", "declined", "changes_asked"]);

/** Events of a proposal that have a sentence of their own. For the link it's by what the field became. */
const PROPOSAL = "proposal";
const LINK_EVENTS: Readonly<Record<string, string>> = { off: "link_off", on: "link_on", new: "link_new" };

const getProposalEvent = ({ record_type, verb, changes, by }: TTimelineEvent): string | undefined => {
  if (record_type !== PROPOSAL) return undefined;
  // The client has no name here, so this is someone on the team who wrote it down
  if (verb === "accepted" && by) return "yes_recorded";
  if (verb !== "updated") return undefined;
  const link = changes.find(({ field }) => field === "link");
  if (link) return LINK_EVENTS[String(link.new)];
  return changes.some(({ field }) => field === "contact") ? "sent_to_another" : undefined;
};

/** These only keep an id or nothing at all, so there's no value to show. */
const WITHOUT_VALUES: ReadonlySet<string> = new Set(["main_contact", "note", "company_id"]);

/** A step that was ticked, or put back */
const STEP = "step";

/** A service that was added or removed. Changes to one are "line_price" and so on, about `{ name, value }`. */
const LINE = "line";
const LINE_FIELD = `${LINE}_`;

/** The values of these are keys the app has words for. */
const WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  kind: { one_off: "deals.export.one_off", retainer: "deals.export.retainer" },
  state: { active: "budgets.list.active", finished: "budgets.list.finished" },
  stage: { lead: "contacts.stages.lead", client: "contacts.stages.client", past: "contacts.stages.past" },
};

const getName = (value: TActivityValue): string | undefined =>
  typeof value === "object" && value !== null && "name" in value && typeof value.name === "string"
    ? value.name
    : undefined;

type RowProps = {
  by: TTimelineEvent["by"];
  /** What the sentence starts with. Its first letter is there when there's no picture */
  name: string;
  at: string;
  children: ReactNode;
  details?: ReactNode;
};

function Row(props: RowProps) {
  const { by, name, at, children, details } = props;
  return (
    <li className="flex gap-3 py-3">
      <span aria-hidden="true" className="shrink-0">
        <Avatar size="sm" src={getFileURL(by?.avatar_url ?? "")} alt="" fallback={name.charAt(0)} />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-body-xs-regular break-words text-primary">{children}</p>
        {details}
        <p>
          <Moment at={at} />
        </p>
      </div>
    </li>
  );
}

/** Something that changed: who, what, and from what to what. */
export function EventRow(props: { row: TTimelineEvent }) {
  const { row } = props;
  // hooks
  const { t } = useTranslation();
  const { write } = useNumbers();
  const showValue = useActivityValue();
  // derived values
  const { title } = row;
  const isByClient = row.record_type === PROPOSAL && BY_CLIENT.has(row.verb);
  const name = row.by?.name ?? t(isByClient ? "team_notes.the_client" : "record_activity.someone");
  const proposalEvent = getProposalEvent(row);
  const verb = VERBS.find((known) => known === row.verb) ?? "updated";
  const step = row.changes.find(({ field }) => field === STEP);
  const known = row.changes.filter(({ field }) => FIELDS.has(field));
  const added = row.changes.filter(({ field, old }) => field === LINE && old === null);
  const removed = row.changes.filter(({ field, old }) => field === LINE && old !== null);
  const changed = row.changes.filter(({ field }) => field.startsWith(LINE_FIELD));
  const withValues = known.filter(({ field }) => !WITHOUT_VALUES.has(field));

  const format = (field: string, value: TActivityValue): string => {
    const words = typeof value === "string" ? WORDS[field]?.[value] : undefined;
    if (words) return t(words);
    if (field === "chance" && value !== null) return t("deals.chance.of", { chance: Number(value) });
    if ((field === "rough_value" || field === "total") && typeof value === "string") return write(value);
    return showValue(value);
  };

  const getSentence = (): string => {
    if (proposalEvent) return t(`team_notes.events.${proposalEvent}`, { name, title });
    if (step)
      return step.new === null
        ? t("team_notes.events.step_reopened", { name, step: showValue(step.old) })
        : t("team_notes.events.step_done", { name, step: showValue(step.new) });
    // Only the names: what a service costs is in the history of its budget
    const lines = [...new Set([...added, ...removed, ...changed].map(({ old, new: next }) => getName(next ?? old)))]
      .filter(Boolean)
      .join(", ");
    if (lines && !known.length) {
      if (added.length) return t("team_notes.events.line_added", { name, title, line: lines });
      return t(`team_notes.events.${removed.length ? "line_removed" : "line_changed"}`, { name, title, line: lines });
    }
    const [first, ...others] = known;
    if (verb === "updated" && first && !others.length)
      return t("team_notes.events.changed", { name, title, field: t(`team_notes.fields.${first.field}`) });
    return t(`team_notes.events.${verb}`, { name, title });
  };

  return (
    <Row
      by={row.by}
      name={name}
      at={row.at}
      details={withValues.map(({ field, old, new: next }) => {
        const values = { old: format(field, old), new: format(field, next) };
        return (
          <p key={field} className="text-body-xs-regular break-words text-secondary">
            {(known.length > 1 || field === "total") && (
              <span className="text-tertiary">{t(`team_notes.fields.${field}`)}: </span>
            )}
            <span className="sr-only">{t("record_activity.from_to", values)}</span>
            <span aria-hidden="true">
              {values.old} <span className="inline-block rtl:rotate-180">→</span> {values.new}
            </span>
          </p>
        );
      })}
    >
      {getSentence()}
    </Row>
  );
}

type MoveProps = {
  workspaceSlug: string;
  row: TTimelineMove;
  showsDeal: boolean;
  nameStage: (stage: TTimelineMove["to"]) => string;
};

/** A deal that went to another stage. */
export function MoveRow(props: MoveProps) {
  const { workspaceSlug, row, showsDeal, nameStage } = props;
  // hooks
  const { t } = useTranslation();
  const stages = { from: nameStage(row.from), to: nameStage(row.to) };

  return (
    <Row
      by={row.by}
      name={row.by?.name ?? row.deal.name}
      at={row.at}
      details={
        showsDeal && (
          <Link
            href={`/${workspaceSlug}/deals/${row.deal.id}/`}
            className="self-start text-body-xs-regular break-words text-secondary hover:underline"
          >
            {row.deal.name}
          </Link>
        )
      }
    >
      {/* The answer of a client moves the deal too, and the row about that says who it was */}
      {row.by
        ? t("team_notes.events.moved", { name: row.by.name, ...stages })
        : t("team_notes.events.moved_itself", stages)}
    </Row>
  );
}
