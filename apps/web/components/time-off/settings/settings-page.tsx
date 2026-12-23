/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { SettingsHeading } from "@/components/settings/heading";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useTeamSums, useTimeOffKindSettings, useTimeOffSettings } from "@/hooks/use-time-off";
// local imports
import { addDays } from "../helper";
import { FirstSteps } from "./first-steps";
import { KindsList } from "./kinds-list";
import { PeopleDays } from "./people-days";
import { YearStart } from "./year-start";

function Section(props: { title: string; description: string; children: ReactNode }) {
  const { title, description, children } = props;
  return (
    <section className="flex flex-col gap-4">
      <SettingsHeading variant="h6" title={title} description={description} />
      {children}
    </section>
  );
}

/** What kinds of time off there are, how many days people get, and from when. */
export const TimeOffSettingsPage = observer(function TimeOffSettingsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const { allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const settings = useTimeOffSettings(workspaceSlug, isAdmin);
  const kinds = useTimeOffKindSettings(workspaceSlug, isAdmin);
  const people = useTeamSums(workspaceSlug, isAdmin);
  const { t } = useTranslation();

  const renderPeople = (yearStart: string) => {
    if (people.data)
      return <PeopleDays workspaceSlug={workspaceSlug} people={people.data.results} yearStart={yearStart} />;
    return people.error ? <PortalLoadError onRetry={() => void people.mutate()} /> : <PortalListLoader />;
  };

  const renderSettings = () => {
    if (!settings.data || !kinds.data) {
      if (!settings.error && !kinds.error) return <PortalListLoader />;
      return <PortalLoadError onRetry={() => void Promise.all([settings.mutate(), kinds.mutate()])} />;
    }
    const { year } = settings.data;
    return (
      <div className="flex flex-col gap-10">
        <FirstSteps workspaceSlug={workspaceSlug} />
        <Section title={t("time_off.kinds.title")} description={t("time_off.kinds.description")}>
          <KindsList workspaceSlug={workspaceSlug} kinds={kinds.data} nextYear={addDays(year.last_day, 1)} />
        </Section>
        <Section title={t("time_off.year.title")} description={t("time_off.year.description")}>
          <YearStart key={settings.data.year_starts} workspaceSlug={workspaceSlug} settings={settings.data} />
        </Section>
        <Section title={t("time_off.people.title")} description={t("time_off.people.description")}>
          {renderPeople(year.first_day)}
        </Section>
        <p className="text-body-xs-regular text-secondary">
          {t("time_off.who_decides")}{" "}
          <Link
            href={`/${workspaceSlug}/settings/approvals/`}
            className="rounded-sm text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {t("time_off.setup.managers")}
          </Link>
        </p>
      </div>
    );
  };

  return (
    <WorkspaceSettingsPageFrame settingsKey="time-off" description={t("time_off.settings_description")}>
      {renderSettings()}
    </WorkspaceSettingsPageFrame>
  );
});
