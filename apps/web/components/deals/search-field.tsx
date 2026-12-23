/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";

const SEARCH_DELAY = 300;

type Props = {
  label: string;
  /** What the list is searched for now */
  value: string;
  onChange: (search: string) => void;
};

/** Searches a moment after someone stops typing. */
export function SearchField(props: Props) {
  const { label, value, onChange } = props;
  // states
  const [typed, setTyped] = useState(value);
  const [sent, setSent] = useState(value);

  // A saved view or the button that clears everything changes it from outside
  if (value !== sent) {
    setSent(value);
    setTyped(value);
  }

  useEffect(() => {
    const wanted = typed.trim();
    if (wanted === sent) return;
    const timer = setTimeout(() => {
      setSent(wanted);
      onChange(wanted);
    }, SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [typed, sent, onChange]);

  return (
    <div className="w-full sm:w-56">
      <InputField
        size="lg"
        orientation="vertical"
        type="search"
        name="search"
        autoComplete="off"
        aria-label={label}
        placeholder={label}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
      />
    </div>
  );
}
