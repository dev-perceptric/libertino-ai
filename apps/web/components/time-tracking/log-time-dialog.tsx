/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { v4 as uuidv4 } from "uuid";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { useTranslation } from "@plane/i18n";
// hooks
import useLocalStorage from "@/hooks/use-local-storage";
import { useReloadTime } from "@/hooks/use-time-tracking";
// local imports
import { today } from "./helper";
import type { TTimeWork } from "./project-and-item";
import { NO_WORK, ProjectAndItem } from "./project-and-item";
import { saveNewEntry } from "./save-new-entry";
import { TimeFormDialog } from "./time-form-dialog";
import type { TTimePerson } from "./use-time-choices";
import { useTimeChoices } from "./use-time-choices";

const getId = (person: TTimePerson) => person.id;
const getName = (person: TTimePerson) => person.name;

type Props = {
  workspaceSlug: string;
  isOpen: boolean;
  onClose: () => void;
};

/** Someone who isn't in a project has nowhere to put their time. */
function NoProjectsDialog(props: Omit<Props, "workspaceSlug">) {
  const { isOpen, onClose } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xs">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{t("time.form.log")}</DialogTitle>
              <DialogDescription>{t("time_weeks.work.no_projects")}</DialogDescription>
            </DialogHeading>
          </DialogHeader>
        </DialogMain>
        <DialogActions>
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("time_weeks.common.close")}
            render={<DialogClose />}
          />
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}

/** Log time from the Time page: for a project, and for a work item if there is one. Admins can do it for others. */
export const LogTimeDialog = observer(function LogTimeDialog(props: Props) {
  const { workspaceSlug, isOpen, onClose } = props;
  // states
  const [pickedWork, setPickedWork] = useState<TTimeWork | undefined>();
  const [pickedPerson, setPickedPerson] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  // Asking again after a lost answer saves it once
  const [entryId, setEntryId] = useState(() => uuidv4());
  // hooks
  const { contains } = useFilter();
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const { storedValue: lastProjectId, setValue: setLastProjectId } = useLocalStorage<string>(
    `TIME_LAST_PROJECT_${workspaceSlug}`,
    ""
  );
  const personId = pickedPerson;
  const { ownId, projects, people } = useTimeChoices(workspaceSlug, personId);
  // derived values
  const usualProject =
    projects.length === 1 ? projects[0] : projects.find((project) => !personId && project.id === lastProjectId);
  const work = pickedWork ?? { ...NO_WORK, projectId: usualProject?.id ?? null };
  const person = personId === ownId ? undefined : personId;

  const close = () => {
    onClose();
    setPickedWork(undefined);
    setPickedPerson(undefined);
    setError(undefined);
    setEntryId(uuidv4());
  };

  if (projects.length === 0 && people.length === 0) return <NoProjectsDialog isOpen={isOpen} onClose={onClose} />;

  return (
    <TimeFormDialog
      isOpen={isOpen}
      title={t("time.form.log")}
      initial={{ minutes: null, date: today(), note: "", is_billable: true }}
      place={
        work.projectId
          ? { workspaceSlug, projectId: work.projectId, issueId: work.item?.id ?? null, userId: person }
          : undefined
      }
      onClose={close}
      onCheck={() => {
        if (!work.projectId) setError(t("time_weeks.work.project_required"));
        return Boolean(work.projectId);
      }}
      onSave={async (payload) => {
        if (!work.projectId) return;
        await saveNewEntry(workspaceSlug, {
          ...payload,
          id: entryId,
          project_id: work.projectId,
          ...(work.item && { issue_id: work.item.id }),
          ...(person && { user_id: person }),
        });
        setLastProjectId(work.projectId);
        void reloadTime();
      }}
    >
      {people.length > 0 && (
        <ComboboxField<string, TTimePerson>
          size="lg"
          label={t("time_weeks.work.who")}
          searchLabel={t("time_weeks.work.find_person")}
          empty={t("common.search.no_matches_found")}
          items={people}
          getItemValue={getId}
          getItemLabel={getName}
          filter={(option, typed) => contains(option.name, typed)}
          value={personId ?? ownId ?? null}
          onValueChange={(id) => {
            if (!id) return;
            setPickedPerson(id);
            setError(undefined);
          }}
        />
      )}
      <ProjectAndItem
        workspaceSlug={workspaceSlug}
        personId={person}
        value={work}
        onChange={(next) => {
          setPickedWork(next);
          setError(undefined);
        }}
        error={error}
      />
    </TimeFormDialog>
  );
});
