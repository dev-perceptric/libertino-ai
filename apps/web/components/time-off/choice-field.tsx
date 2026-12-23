/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId } from "react";

type Props<TValue extends string> = {
  label: string;
  value: TValue;
  options: { value: TValue; label: string }[];
  onChange: (value: TValue) => void;
};

/** A few short answers next to each other, to pick one from. */
export function ChoiceField<TValue extends string>(props: Props<TValue>) {
  const { label, value, options, onChange } = props;
  const name = useId();

  return (
    <fieldset>
      <legend className="mb-1.5 text-body-sm-medium text-primary">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="cursor-pointer rounded-lg border border-subtle bg-layer-2 px-3 py-1.5 text-body-xs-medium text-primary hover:bg-layer-2-hover has-checked:border-accent-strong has-checked:bg-accent-primary/10 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-strong has-focus-visible:outline-solid"
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
