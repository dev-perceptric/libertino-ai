/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TDealStepPayload } from "@plane/types";
// components
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";

const MAX_TEXT = 300;

type Props = {
  deal: Pick<TDealDetail, "owner" | "people">;
  initial?: { text: string; personId: string | null; dueOn: string | null };
  submitLabel: string;
  /** The words of the second button, for a form that can be left */
  cancelLabel?: string;
  hasFocus?: boolean;
  onSubmit: (step: TDealStepPayload) => Promise<boolean>;
  onCancel?: () => void;
};

/** What to do, who does it and by when, in one row. */
export const StepForm = observer(function StepForm(props: Props) {
  const { deal, initial, submitLabel, cancelLabel, hasFocus, onSubmit, onCancel } = props;
  // states
  const [text, setText] = useState(initial?.text ?? "");
  const [personId, setPersonId] = useState(initial?.personId ?? deal.owner?.id ?? null);
  const [dueOn, setDueOn] = useState(initial?.dueOn ?? null);
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  // store hooks
  const { data: userProfile } = useUserProfile();
  // hooks
  const { t } = useTranslation();
  // derived values
  const people = [...(deal.owner ? [deal.owner] : []), ...deal.people];
  // Before anything's typed, one calm line is enough
  const isStarted = Boolean(text || initial || onCancel);

  useEffect(() => {
    if (hasFocus) inputRef.current?.focus();
  }, [hasFocus]);

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (isSaving) return;
    if (!text.trim()) {
      setError(t("deals.steps.text_required"));
      inputRef.current?.focus();
      return;
    }
    setIsSaving(true);
    const isSaved = await onSubmit({ text: text.trim(), person_id: personId, due_on: dueOn });
    setIsSaving(false);
    if (!isSaved || initial) return;
    setText("");
    setDueOn(null);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLFormElement>): void => {
    if (e.key !== "Escape" || !onCancel || e.defaultPrevented) return;
    e.stopPropagation();
    onCancel();
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      onKeyDown={handleKeyDown}
      noValidate
      className="flex flex-wrap items-start gap-2"
    >
      <div className="min-w-56 flex-1 max-sm:basis-full">
        <InputField
          ref={inputRef}
          size="md"
          orientation="vertical"
          name="step"
          autoComplete="off"
          aria-label={t("deals.steps.text")}
          placeholder={t("deals.steps.placeholder")}
          maxLength={MAX_TEXT}
          value={text}
          error={error}
          onChange={(e) => {
            setText(e.target.value);
            setError(undefined);
          }}
        />
      </div>
      {isStarted && (
        <>
          {people.length > 1 && (
            <SelectField
              variant="secondary"
              size="md"
              width="fit"
              aria-label={t("deals.steps.person")}
              options={people.map(({ id, name }) => ({ value: id, label: name }))}
              value={personId}
              onValueChange={setPersonId}
            />
          )}
          <div className="w-40 shrink-0 max-sm:w-full">
            <DateSelect
              variant="select-md"
              value={dueOn ? parseDay(dueOn) : null}
              onChange={(date) => setDueOn(date ? (toPayloadDate(date) ?? null) : null)}
              placeholder={t("deals.steps.by_when")}
              icon={<CalendarOutline />}
              clearable
              weekStartsOn={userProfile?.start_of_the_week}
            />
          </div>
          <Button type="submit" variant="primary" size="md" stretch="auto" label={submitLabel} loading={isSaving} />
          {onCancel && cancelLabel && (
            <Button variant="ghost" size="md" stretch="auto" label={cancelLabel} onClick={onCancel} />
          )}
        </>
      )}
    </form>
  );
});
