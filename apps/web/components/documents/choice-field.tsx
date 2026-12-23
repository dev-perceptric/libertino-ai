/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { CSSProperties } from "react";
import { useId } from "react";
// plane imports
import { cn } from "@plane/utils";

type TChoice<T extends string> = { value: T; label: string; style?: CSSProperties };

type Props<T extends string> = {
  label: string;
  choices: TChoice<T>[];
  value: T;
  onChange: (value: T) => void;
};

/** One of a few, side by side. */
export function ChoiceField<T extends string>(props: Props<T>) {
  const { label, choices, value, onChange } = props;
  const name = useId();

  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="pb-1.5 text-body-sm-medium text-primary">{label}</legend>
      <div className="grid grid-cols-2 gap-2">
        {choices.map((choice) => (
          <label
            key={choice.value}
            className={cn(
              "flex min-h-10 cursor-pointer items-center justify-center rounded-md border px-3 py-2 text-center text-body-sm-regular text-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-strong",
              choice.value === value
                ? "border-accent-strong bg-accent-primary/10"
                : "border-subtle bg-layer-2 hover:bg-layer-2-hover"
            )}
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={choice.value === value}
              onChange={() => onChange(choice.value)}
            />
            <span style={choice.style}>{choice.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
