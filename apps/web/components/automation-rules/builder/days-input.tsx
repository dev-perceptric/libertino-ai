/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
// local imports
import { MAX_DAYS } from "../content";

type Props = {
  label: string;
  /** Never below zero. Whether it's before or after is said next to it. */
  value: number;
  min?: number;
  onChange: (days: number) => void;
};

/** A number of days. It can be emptied to type another one, and shows the last number again when it's left empty. */
export function DaysInput(props: Props) {
  const { label, value, min = 0, onChange } = props;
  // states
  const [draft, setDraft] = useState<string>();

  const handleChange = (text: string) => {
    if (!text) {
      setDraft("");
      return;
    }
    const days = Math.min(Math.abs(Math.round(Number(text))), MAX_DAYS);
    // Without the zero someone typed over
    setDraft(String(days));
    if (days >= min) onChange(days);
  };

  return (
    <InputField
      size="lg"
      orientation="vertical"
      type="number"
      inputMode="numeric"
      min={min}
      max={MAX_DAYS}
      aria-label={label}
      value={draft ?? value}
      onChange={({ target }) => handleChange(target.value)}
      onBlur={() => setDraft(undefined)}
    />
  );
}
