/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId } from "react";
// plane imports
import type { TTimeOffKind } from "@plane/types";
// local imports
import { useKindName } from "./helper";
import { KindIcon } from "./kind-icon";

type Props = {
  label: string;
  kinds: TTimeOffKind[];
  value: string | undefined;
  onChange: (id: string) => void;
};

/** What kind of time off it is: a tile each, to pick one from. */
export function KindPicker(props: Props) {
  const { label, kinds, value, onChange } = props;
  // hooks
  const name = useId();
  const getName = useKindName();

  return (
    <fieldset>
      <legend className="mb-1.5 text-body-sm-medium text-primary">{label}</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {kinds.map((kind) => (
          <label
            key={kind.id}
            className="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-subtle bg-layer-2 p-2 hover:bg-layer-2-hover has-checked:border-accent-strong has-checked:bg-accent-primary/10 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-strong has-focus-visible:outline-solid"
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={kind.id}
              checked={kind.id === value}
              onChange={() => onChange(kind.id)}
            />
            <KindIcon kind={kind} size="sm" />
            <span className="min-w-0 text-body-xs-medium break-words text-primary">{getName(kind)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
