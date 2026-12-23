/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import type { TWizardError } from "@plane/blocks/wizard";
import { setToast } from "@plane/blocks/toast";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TProjectBuild } from "@plane/types";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
// services
import type { TTemplateError } from "@/services/project-templates.service";
import { ProjectTemplatesService } from "@/services/project-templates.service";

const templatesService = new ProjectTemplatesService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
const TEMPLATES_KEY = "PROJECT_TEMPLATES";
/** How often a build is asked how far it is. */
const ASK_EVERY_MS = 1000;
/** This many questions without an answer count as a lost connection. */
const MAX_MISSES = 8;
const NOT_FOUND = 404;

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** The workspace's templates. Guests never load them. */
export const useProjectTemplates = (workspaceSlug: string, archived = false, isNeeded = true) => {
  const { allowPermissions } = useUserPermissions();
  const canUse = allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const key = canUse && isNeeded ? `${TEMPLATES_KEY}_${workspaceSlug}_${archived ? "archived" : "in_use"}` : null;
  return { canUse, ...useSWR(key, () => templatesService.templates(workspaceSlug, archived)) };
};

/** Reload every list of templates after one was saved, changed or deleted. */
export const useReloadProjectTemplates = () => {
  const { mutate } = useSWRConfig();
  return useCallback(() => mutate((key) => typeof key === "string" && key.startsWith(TEMPLATES_KEY)), [mutate]);
};

class LostConnectionError extends Error {}

const isRunning = (build: TProjectBuild): boolean => build.state === "waiting" || build.state === "working";

/** Asks until the build ends, whether or not anyone still looks. */
const followBuild = async (
  workspaceSlug: string,
  build: TProjectBuild,
  onProgress: (build: TProjectBuild) => void,
  misses = 0
): Promise<TProjectBuild> => {
  if (!isRunning(build)) return build;
  onProgress(build);
  await wait(ASK_EVERY_MS);
  const answer = await templatesService.build(workspaceSlug, build.id).catch((error: TTemplateError) => {
    if (error.status === NOT_FOUND || misses + 1 >= MAX_MISSES) throw new LostConnectionError();
    return undefined;
  });
  return answer
    ? followBuild(workspaceSlug, answer, onProgress)
    : followBuild(workspaceSlug, build, onProgress, misses + 1);
};

type TProgress = { name: string; done: number; total: number };

type TBuildRequest = {
  name: string;
  /** Starts the build. */
  start: () => Promise<TProjectBuild>;
  /** Runs once the project is in the sidebar. */
  onBuilt?: (projectId: string) => void;
};

/**
 * Sets up a project and follows it to the end. Closing the wizard doesn't stop it: then a message says how it went.
 * `run` answers like a wizard's `onSubmit`.
 */
export const useProjectBuild = (workspaceSlug: string, isOpen: boolean) => {
  // states
  const [progress, setProgress] = useState<TProgress | undefined>();
  const [projectId, setProjectId] = useState<string | undefined>();
  // refs
  const isWatchedRef = useRef(isOpen);
  // router
  const router = useAppRouter();
  // store hooks
  const { fetchProjects } = useProject();
  const { fetchUserProjectPermissions } = useUserPermissions();
  // hooks
  const { mutate } = useSWRConfig();
  const { t } = useTranslation();

  useEffect(() => {
    isWatchedRef.current = isOpen;
    return () => {
      isWatchedRef.current = false;
    };
  }, [isOpen]);

  const openProject = (id: string | undefined): void => {
    if (id) router.push(`/${workspaceSlug}/projects/${id}/issues/`);
  };

  const fail = (error: unknown, name: string): TWizardError => {
    const { error: message, field } = (error ?? {}) as TTemplateError;
    const fallback =
      error instanceof LostConnectionError ? "project_templates.build.lost" : "project_templates.build.failed";
    const failure = { message: message ?? t(fallback, { name }), stepId: field };
    setProgress(undefined);
    if (!isWatchedRef.current)
      setToast({
        type: "error",
        title: t("project_templates.build.failed_title", { name }),
        message: failure.message,
      });
    return failure;
  };

  const run = async ({ name, start, onBuilt }: TBuildRequest): Promise<TWizardError | undefined> => {
    try {
      const build = await followBuild(workspaceSlug, await start(), ({ done, total }) =>
        setProgress({ name, done, total })
      );
      const { project_id: id, error, field } = build;
      // Without a field there's no answer to change, so our own words say it better
      if (!id) return fail(error && field ? { error, field } : undefined, name);
      setProjectId(id);
      // The new project belongs in the sidebar right away, and at its client. It's there even if this fails
      await Promise.allSettled([
        fetchProjects(workspaceSlug),
        fetchUserProjectPermissions(workspaceSlug),
        mutate(`CLIENTS_${workspaceSlug}`),
      ]);
      onBuilt?.(id);
      if (!isWatchedRef.current)
        setToast({
          type: "success",
          title: t("project_templates.build.ready", { name }),
          actionItems: [{ label: t("project_templates.build.open"), onClick: () => openProject(id) }],
        });
      return undefined;
    } catch (error) {
      return fail(error, name);
    }
  };

  return { progress, run, openProject: () => openProject(projectId) };
};
