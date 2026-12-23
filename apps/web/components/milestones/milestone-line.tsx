/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { AddOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TMilestone, TMilestoneChange } from "@plane/types";
// components
import { showTimeError, today } from "@/components/time-tracking/helper";
// hooks
import { milestonesService, useMilestones } from "@/hooks/use-milestones";
// local imports
import { DoneQuestion } from "./done-question";
import { getMilestoneTones } from "./helper";
import { MilestoneDialog } from "./milestone-dialog";
import { MilestoneMenu } from "./milestone-menu";
import { MilestoneTrack } from "./milestone-track";

type Props = { workspaceSlug: string; projectId: string; isArchived: boolean };

function LineLoader() {
  return (
    <Loader className="flex gap-4">
      {["1", "2", "3"].map((key) => (
        <div key={key} className="flex flex-1 flex-col gap-2">
          <Loader.Item height="20px" width="20px" className="rounded-full" />
          <Loader.Item height="14px" width="70%" />
          <Loader.Item height="12px" width="50%" />
        </div>
      ))}
    </Loader>
  );
}

/** The dates of a project that matter, on top of its overview. */
export const MilestoneLine = observer(function MilestoneLine(props: Props) {
  const { workspaceSlug, projectId, isArchived } = props;
  // refs
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // states. What was open stays in here, so a dialog keeps its text while it closes
  const [form, setForm] = useState<{ isOpen: boolean; milestone?: TMilestone }>({ isOpen: false });
  const [removal, setRemoval] = useState<{ isOpen: boolean; milestone?: TMilestone }>({ isOpen: false });
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const { data, error, isLoading, mutate } = useMilestones(workspaceSlug, projectId);
  const { t } = useTranslation();

  if (!data && !error && !isLoading) return null;

  const canEdit = Boolean(data?.can_edit) && !isArchived;
  const milestones = data?.milestones ?? [];
  const tones = getMilestoneTones(milestones, today());
  const questions = canEdit ? milestones.filter(({ asks_done }) => asks_done) : [];

  // Members can't add one, so an empty line tells them nothing
  if (data && !milestones.length && !canEdit) return null;

  const change = async (milestone: TMilestone, payload: TMilestoneChange) => {
    try {
      await milestonesService.change(workspaceSlug, projectId, milestone.id, payload);
      await mutate();
      return true;
    } catch (changeError) {
      showTimeError(t("project_milestones.save_error"), changeError, t("client_portal.common.try_again"));
      return false;
    }
  };

  const handleAnswer = async (milestone: TMilestone, answer: "done" | "not_yet") => {
    const isSaved = await change(milestone, answer === "done" ? { state: "done" } : { not_done_yet: true });
    if (!isSaved) return;
    // The question is gone, and the button that had the focus with it
    requestAnimationFrame(() => {
      const nextQuestion = sectionRef.current?.querySelector<HTMLElement>("[data-questions] button");
      (nextQuestion ?? headingRef.current)?.focus();
    });
  };

  const handleDelete = async () => {
    if (!removal.milestone) return;
    setIsDeleting(true);
    try {
      await milestonesService.remove(workspaceSlug, projectId, removal.milestone.id);
      setRemoval({ ...removal, isOpen: false });
      await mutate();
      headingRef.current?.focus();
    } catch (deleteError) {
      showTimeError(t("project_milestones.delete_error"), deleteError, t("client_portal.common.try_again"));
    } finally {
      setIsDeleting(false);
    }
  };

  const getDetails = ({ work, company_name }: TMilestone) => [
    ...(work.total ? [t("project_milestones.work_done", work)] : []),
    ...(company_name ? [t("project_milestones.share_one", { client: company_name })] : []),
  ];

  const renderLine = () => {
    if (!data && error)
      return (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-subtle px-4 py-3">
          <p role="alert" className="text-body-xs-regular text-secondary">
            {t("project_milestones.load_error")}
          </p>
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("project_milestones.retry")}
            onClick={() => void mutate()}
          />
        </div>
      );
    if (!data) return <LineLoader />;
    if (!milestones.length)
      return (
        <div className="flex flex-col gap-0.5 rounded-lg border border-subtle px-4 py-3.5">
          <p className="text-body-xs-medium text-primary">{t("project_milestones.empty.title")}</p>
          <p className="text-body-xs-regular text-tertiary">{t("project_milestones.empty.description")}</p>
        </div>
      );
    return (
      <MilestoneTrack
        label={t("project_milestones.title")}
        points={milestones.map((milestone) => ({
          id: milestone.id,
          name: milestone.name,
          date: milestone.date,
          color: milestone.color,
          tone: tones.get(milestone.id) ?? "planned",
          details: getDetails(milestone),
          action: canEdit && (
            <MilestoneMenu
              milestone={milestone}
              onEdit={() => setForm({ isOpen: true, milestone })}
              onDelete={() => setRemoval({ isOpen: true, milestone })}
              onChangeState={(state) => void change(milestone, { state })}
            />
          ),
        }))}
      />
    );
  };

  return (
    <section ref={sectionRef} className="flex flex-col gap-3">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h2 ref={headingRef} tabIndex={-1} className="text-body-sm-semibold text-primary outline-none">
          {t("project_milestones.title")}
        </h2>
        {canEdit && (
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            icon={<Icon icon={AddOutline} />}
            label={t("project_milestones.add")}
            onClick={() => setForm({ isOpen: true })}
          />
        )}
      </div>
      {renderLine()}
      {questions.length > 0 && (
        <ul data-questions className="flex flex-col gap-2">
          {questions.map((milestone) => (
            <DoneQuestion
              key={milestone.id}
              milestone={milestone}
              onAnswer={(answer) => handleAnswer(milestone, answer)}
            />
          ))}
        </ul>
      )}
      {data && canEdit && (
        <>
          <MilestoneDialog
            isOpen={form.isOpen}
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            clients={data.clients}
            milestone={form.milestone}
            onClose={() => setForm({ ...form, isOpen: false })}
            onSaved={() => void mutate()}
          />
          <ConfirmDialog
            isOpen={removal.isOpen}
            title={t("project_milestones.delete.title", { name: removal.milestone?.name ?? "" })}
            content={
              removal.milestone?.company_name
                ? t("project_milestones.delete.text", { client: removal.milestone.company_name })
                : t("project_milestones.delete.text_team")
            }
            primaryButtonText={{
              loading: t("project_milestones.delete.action"),
              default: t("project_milestones.delete.action"),
            }}
            secondaryButtonText={t("time.form.cancel")}
            isSubmitting={isDeleting}
            handleClose={() => setRemoval({ ...removal, isOpen: false })}
            handleSubmit={handleDelete}
          />
        </>
      )}
    </section>
  );
});
