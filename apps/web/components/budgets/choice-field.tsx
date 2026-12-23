/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";

type Props<TValue extends string> = {
  name: string;
  label: string;
  hint?: ReactNode;
  options: readonly { value: TValue; label: string; description?: ReactNode }[];
  value: TValue;
  onChange: (value: TValue) => void;
};

/** One of a few choices, each with a line that says what it does. */
export function ChoiceField<TValue extends string>(props: Props<TValue>) {
  const { name, label, hint, options, value, onChange } = props;

  return (
    <RadioGroupField<TValue>
      size="lg"
      density="comfortable"
      name={name}
      label={label}
      hint={hint}
      value={value}
      onValueChange={(next) => onChange(next)}
    >
      {options.map((option) => (
        <RadioGroupFieldOption
          key={option.value}
          value={option.value}
          label={option.label}
          description={option.description}
        />
      ))}
    </RadioGroupField>
  );
}
