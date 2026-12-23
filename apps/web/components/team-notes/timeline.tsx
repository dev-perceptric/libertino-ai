/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TTimelineRow } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { useDealNames } from "@/components/deals/helper";
// hooks
import { useReloadDeals } from "@/hooks/use-deals";
import { useReloadTimelines, useTimeline } from "@/hooks/use-team-notes";
// services
import type { TNoteSubject } from "@/services/team-note.service";
import { TeamNoteService } from "@/services/team-note.service";
// local imports
import { EventRow, MoveRow } from "./event-row";
import { TeamNote } from "./note";
import { NoteEditor } from "./note-editor";

const teamNoteService = new TeamNoteService();

const PAGE = 20;

type Props = {
  workspaceSlug: string;
  subject: TNoteSubject;
  onlyNotes?: boolean;
  canWrite?: boolean;
};

/** What the team wrote about a deal or a client, and what happened, newest first. */
export const Timeline = observer(function Timeline(props: Props) {
  const { workspaceSlug, subject, onlyNotes = false, canWrite = false } = props;
  // states
  const [count, setCount] = useState(PAGE);
  // hooks
  const { data, error, mutate, isValidating } = useTimeline(workspaceSlug, subject, { onlyNotes, count });
  const reload = useReloadTimelines();
  const reloadDeals = useReloadDeals();
  const names = useDealNames();
  const { t } = useTranslation();
  // derived values
  const showsDeal = subject.type === "clients";

  const renderRow = (row: TTimelineRow) => {
    if (row.kind === "note")
      return <TeamNote key={`note-${row.id}`} workspaceSlug={workspaceSlug} row={row} showsDeal={showsDeal} />;
    if (row.kind === "move")
      return (
        <MoveRow
          key={`move-${row.id}`}
          workspaceSlug={workspaceSlug}
          row={row}
          showsDeal={showsDeal}
          nameStage={names.stage}
        />
      );
    return <EventRow key={`event-${row.id}`} row={row} />;
  };

  const renderList = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (!data.results.length)
      return (
        <p className="py-4 text-body-sm-regular text-tertiary">
          {t(canWrite ? "team_notes.empty" : "team_notes.empty_reading")}
        </p>
      );
    return (
      <>
        <ul className="flex flex-col divide-y divide-subtle">{data.results.map(renderRow)}</ul>
        {data.total > data.results.length && (
          <span className="self-start pt-3">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("time.report.show_more")}
              loading={isValidating}
              onClick={() => setCount((current) => current + PAGE)}
            />
          </span>
        )}
      </>
    );
  };

  return (
    <div className="flex max-w-3xl flex-col gap-3">
      {canWrite && (
        <NoteEditor
          key={subject.id}
          workspaceSlug={workspaceSlug}
          id={subject.id}
          onSave={async (payload) => {
            await teamNoteService.add(workspaceSlug, subject, payload);
            // Someone may have been added to the deal along the way
            void (payload.add_ids?.length ? reloadDeals() : reload());
          }}
        />
      )}
      {renderList()}
    </div>
  );
});
