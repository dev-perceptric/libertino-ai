/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { useParams } from "next/navigation";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Loader } from "@plane/blocks/skeleton";
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TProjectClosing } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useAppRouter } from "@/hooks/use-app-router";
import { useProjectClosing } from "@/hooks/use-project-closing";
// local imports
import { OpenRow } from "./open-row";

const KEEP = "keep";
const LOSE = "lose";

type Props = {
  workspaceSlug: string;
  project: { id: string; name: string };
  isOpen: boolean;
  onClose: () => void;
};

const CloseSteps = observer(function CloseSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, project, isOpen, onClose, onRestart } = props;
  // states
  const [resolve, setResolve] = useState<string[]>([]);
  const [access, setAccess] = useState<typeof KEEP | typeof LOSE>(KEEP);
  const [closing, setClosing] = useState<TProjectClosing | undefined>();
  // router
  const router = useAppRouter();
  const { projectId: currentProjectId } = useParams();
  // store hooks
  const { setProjectArchivedAt } = useProject();
  // hooks
  const { data, error, mutate, close } = useProjectClosing(workspaceSlug, isOpen ? project.id : null);
  const { t } = useTranslation();
  // derived values
  // Only an answer from the server has a reason, such as who can close it. Trying again wouldn't change that
  const reason = getErrorMessage(error, "");
  const isReady = !!data && !data.is_closed && !error;
  const open = data?.open ?? [];
  const clientNames = data?.clients.map(({ name }) => name).join(", ") ?? "";
  const projectsUrl = `/${workspaceSlug}/projects/`;

  const toggle = (key: string, isResolved: boolean): void =>
    setResolve((current) => (isResolved ? [...current, key] : current.filter((other) => other !== key)));

  /** What people see when there's nothing to choose. */
  const renderNotReady = (): ReactNode => {
    if (reason)
      return (
        <p role="alert" className="text-body-md-regular text-secondary">
          {reason}
        </p>
      );
    if (error)
      return (
        <div role="alert" className="flex flex-col items-start gap-3">
          <p className="text-body-md-regular text-secondary">{t("project_closing.load_failed")}</p>
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("project_closing.retry")}
            onClick={() => void mutate()}
          />
        </div>
      );
    if (data?.is_closed)
      return (
        <div className="flex flex-col items-start gap-3">
          <p className="text-body-md-regular text-secondary">
            {data.closed_by
              ? t("project_closing.already_closed", { name: data.closed_by })
              : t("project_closing.already_archived")}
          </p>
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            nativeButton={false}
            label={t("project_closing.go_to_projects")}
            render={<Link href={projectsUrl} onClick={onClose} />}
          />
        </div>
      );
    return (
      <Loader className="flex flex-col gap-2">
        <Loader.Item height="68px" width="100%" />
        <Loader.Item height="68px" width="100%" />
        <Loader.Item height="68px" width="100%" />
      </Loader>
    );
  };

  const openStep: TWizardStep = {
    id: "open",
    title: t("project_closing.steps.open"),
    description: isReady ? t(open.length ? "project_closing.intro" : "project_closing.nothing_open") : undefined,
    isBusy: !isReady,
    content: isReady ? (
      <ul className="flex flex-col gap-2">
        {open.map((work) => (
          <OpenRow
            key={work.key}
            work={work}
            isResolved={resolve.includes(work.key)}
            onResolve={(isResolved) => toggle(work.key, isResolved)}
          />
        ))}
      </ul>
    ) : (
      renderNotReady()
    ),
  };

  const clientStep: TWizardStep = {
    id: "client",
    title: t("project_closing.client.question", { client: clientNames }),
    content: (
      <WizardChoices
        value={access}
        onChange={(value) => setAccess(value === LOSE ? LOSE : KEEP)}
        options={[KEEP, LOSE].map((value) => ({
          value,
          label: t(`project_closing.client.${value}`),
          description: t(`project_closing.client.${value}_description`),
        }))}
      />
    ),
  };

  const summary = [
    t("project_closing.summary.list"),
    ...open.map(({ key, text_key, count }) =>
      resolve.includes(key)
        ? t("project_closing.summary.resolved", {
            title: t(`${text_key}.title`, { count }),
            resolve: t(`${text_key}.resolve`),
          })
        : t("project_closing.summary.left", { title: t(`${text_key}.title`, { count }) })
    ),
    ...(clientNames
      ? [
          t(access === KEEP ? "project_closing.summary.client_keeps" : "project_closing.summary.client_loses", {
            client: clientNames,
          }),
        ]
      : []),
    t("project_closing.summary.hours"),
    t("project_closing.summary.reopen"),
  ];

  const checkStep: TWizardStep = {
    id: "check",
    title: t("project_closing.steps.check"),
    description: t("project_closing.check_intro"),
    content: (
      <ul className="flex list-disc flex-col gap-2 pl-5 text-body-md-regular text-secondary">
        {summary.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    ),
  };

  const handleSubmit = async () => {
    try {
      setClosing(await close({ client_keeps_access: access === KEEP, resolve }));
      return undefined;
    } catch (submitError) {
      return {
        message: getErrorMessage(submitError, `${t("project_closing.failed")}. ${t("client_portal.common.try_again")}`),
      };
    }
  };

  const handleClosed = (): void => {
    // Only now, because the menu this came from leaves the list together with the project
    if (closing) {
      setProjectArchivedAt(project.id, closing.closed_at);
      if (currentProjectId?.toString() === project.id) router.push(projectsUrl);
    }
    onRestart();
  };

  return (
    <Wizard
      isOpen={isOpen}
      title={t("project_closing.title", { project: project.name })}
      steps={[openStep, ...(clientNames ? [clientStep] : []), checkStep]}
      submitLabel={t("project_closing.submit")}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={handleClosed}
      hasChanges={isReady && (resolve.length > 0 || access === LOSE)}
      done={{
        title: t("project_closing.done_title"),
        description: t("project_closing.done", { project: project.name }),
        primaryAction: { label: t("wizard.done"), onClick: onClose },
      }}
    />
  );
});

/** Closes a project, after a look at what's still open in it. */
export function CloseProjectWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <CloseSteps key={run} {...props} onRestart={restart} />;
}
