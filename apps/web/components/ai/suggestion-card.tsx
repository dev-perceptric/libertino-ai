/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { DueDateOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TAISuggestion } from "@plane/types";
// components
import { MemberSelect } from "@/components/dropdowns/member/member-select";
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { SourceLink } from "./source-link";

const MAX_NAME = 255;
const MAX_TEXT = 10_000;

/** What someone makes of a suggestion before it becomes a work item. */
export type TSuggestionDraft = {
  key: string;
  suggestion: TAISuggestion;
  isKept: boolean;
  name: string;
  text: string;
  assigneeId: string | null;
  targetDate: string | null;
  error?: string;
};

type Props = {
  projectId: string;
  draft: TSuggestionDraft;
  onChange: (changes: Partial<TSuggestionDraft>) => void;
};

/** The words a person or a date comes from, so it's easy to check. */
function FromText(props: { words: string }) {
  const { words } = props;
  // plane hooks
  const { t } = useTranslation();
  if (!words) return null;
  return (
    <p className="mt-1 text-caption-md-regular break-words text-tertiary">
      {t("ai_assistant.notes.from_text", { words })}
    </p>
  );
}

export const SuggestionCard = observer(function SuggestionCard(props: Props) {
  const { projectId, draft, onChange } = props;
  const { suggestion, isKept, name, text, assigneeId, targetDate, error } = draft;
  const { same_as: sameAs, person_words: personWords, date_words: dateWords } = suggestion;
  // hooks
  const { t } = useTranslation();
  const { data: userProfile } = useUserProfile();

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-subtle bg-layer-2 p-3">
      <CheckboxField
        size="lg"
        label={isKept ? t("ai_assistant.notes.keep") : t("ai_assistant.notes.keep_named", { name })}
        checked={isKept}
        onCheckedChange={(checked) => onChange({ isKept: checked, error: undefined })}
      />
      {sameAs && (
        <p className="text-body-xs-regular break-words text-secondary">
          {t("ai_assistant.notes.looks_like")} <SourceLink url={sameAs.url} label={`${sameAs.key} ${sameAs.name}`} />
          {sameAs.is === "done" && <> {t("ai_assistant.notes.is_done")}</>}
          {sameAs.is === "waiting" && <> {t("ai_assistant.notes.is_waiting")}</>}
        </p>
      )}
      {isKept && (
        <>
          <InputField
            size="lg"
            orientation="vertical"
            name="title"
            label={t("ai_assistant.notes.name")}
            autoComplete="off"
            maxLength={MAX_NAME}
            value={name}
            error={error}
            onChange={(e) => onChange({ name: e.target.value, error: undefined })}
          />
          <TextAreaField
            size="lg"
            label={t("ai_assistant.notes.text")}
            autoResize
            rows={2}
            maxRows={8}
            maxLength={MAX_TEXT}
            value={text}
            onChange={(e) => onChange({ text: e.target.value, error: undefined })}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <fieldset className="flex min-w-0 flex-col">
              <legend className="mb-1.5 text-body-sm-medium text-primary">{t("ai_assistant.notes.person")}</legend>
              <MemberSelect
                variant="select-md"
                className="w-full max-w-none"
                projectId={projectId}
                value={assigneeId}
                onChange={(id) => onChange({ assigneeId: id || null, error: undefined })}
                placeholder={t("ai_assistant.notes.nobody")}
                clearLabel={t("ai_assistant.notes.nobody")}
                clearable
              />
              <FromText words={personWords} />
            </fieldset>
            <fieldset className="flex min-w-0 flex-col">
              <legend className="mb-1.5 text-body-sm-medium text-primary">{t("ai_assistant.notes.date")}</legend>
              <DateSelect
                variant="select-md"
                className="w-full max-w-none"
                value={targetDate ? parseDay(targetDate) : null}
                onChange={(day) => onChange({ targetDate: day ? toPayloadDate(day) : null, error: undefined })}
                placeholder={t("ai_assistant.notes.no_date")}
                weekStartsOn={userProfile?.start_of_the_week}
                icon={<DueDateOutline />}
                clearable
              />
              <FromText words={dateWords} />
            </fieldset>
          </div>
        </>
      )}
    </li>
  );
});
