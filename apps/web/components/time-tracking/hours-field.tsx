/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { TextButton } from "@makeplane/propel/components/text-button";
import { useTranslation } from "@plane/i18n";
// hooks
import useDebounce from "@/hooks/use-debounce";
// local imports
import { toHoursText, useDuration } from "./helper";
import { useReadHours } from "./use-read-hours";

const PAUSE = 800;

type Props = {
  /** In minutes. Empty while nothing it understands is typed. */
  value: number | null;
  onChange: (minutes: number | null) => void;
  label: string;
  name: string;
  isRequired?: boolean;
  /** Says what's missing when someone saves without hours. */
  error?: string;
  hint?: string;
  placeholder?: string;
  /** Nothing is an answer too, such as no hours to bill. */
  allowsNothing?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
};

/** Hours the way people type them. It says what it understood, and asks when a number could be minutes. */
export function HoursField(props: Props) {
  const { value, onChange, label, name, isRequired, error, hint, placeholder, allowsNothing, autoFocus, disabled } =
    props;
  // states
  const [text, setText] = useState(() => (allowsNothing && value === 0 ? "0" : toHoursText(value)));
  const [reported, setReported] = useState(value);
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  // hooks
  const readHours = useReadHours();
  const { t } = useTranslation();
  const formatDuration = useDuration();

  // Another field can set the hours too, such as when a timer really stopped
  if (value !== reported) {
    setReported(value);
    setText(toHoursText(value));
  }

  // derived values
  const read = readHours(text);
  const isBad = read.kind === "bad";
  const understood = {
    minutes: () => ("minutes" in read ? formatDuration(read.minutes) : ""),
    ask: () => ("minutes" in read ? t("time_weeks.hours.ask", { minutes: read.minutes }) : ""),
    empty: () => "",
    bad: () => t("time_weeks.hours.try"),
  }[read.kind]();
  const spoken = useDebounce(understood, PAUSE);

  const report = (minutes: number | null) => {
    setReported(minutes);
    onChange(minutes);
  };

  const handleChange = (typed: string) => {
    setText(typed);
    const next = readHours(typed);
    if (next.kind === "minutes") report(next.minutes);
    else report(allowsNothing && next.kind === "empty" && typed.trim() ? 0 : null);
  };

  const takeMinutes = () => {
    if (read.kind !== "ask") return;
    setText(toHoursText(read.minutes));
    report(read.minutes);
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter answers the question first. The next one saves
    if (event.key !== "Enter" || read.kind !== "ask") return;
    event.preventDefault();
    takeMinutes();
  };

  return (
    <div className="flex flex-col gap-1">
      <InputField
        ref={inputRef}
        size="lg"
        orientation="vertical"
        name={name}
        autoComplete="off"
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus={autoFocus}
        label={label}
        required={isRequired}
        disabled={disabled}
        placeholder={placeholder ?? t("time_weeks.hours.placeholder")}
        hint={text ? undefined : hint}
        error={text ? undefined : error}
        aria-invalid={isBad || Boolean(error && !text)}
        value={text}
        onChange={(event) => handleChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      {understood && (
        <p className="flex items-center gap-2 text-caption-md-regular text-tertiary tabular-nums">
          <span className={isBad ? "text-danger-primary" : undefined}>{understood}</span>
          {read.kind === "ask" && (
            <TextButton size="md" variant="primary" label={t("time_weeks.hours.yes")} onClick={takeMinutes} />
          )}
        </p>
      )}
      <span aria-live="polite" className="sr-only">
        {spoken}
      </span>
    </div>
  );
}
