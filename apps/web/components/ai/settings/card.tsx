/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId } from "react";
import type { ReactNode } from "react";

type Props = {
  /** For a link to this card */
  id?: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
};

/** One group of settings on the AI page. */
export function AISettingsCard(props: Props) {
  const { id, title, description, children } = props;
  const titleId = useId();

  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      aria-labelledby={titleId}
      // A picker is at least 18rem wide by itself, which is more than fits on a small phone
      className="flex flex-col gap-5 rounded-lg border border-subtle bg-layer-2 p-4 outline-none [&_[role=combobox]]:min-w-0"
    >
      <div className="flex flex-col gap-1">
        <h4 id={titleId} className="text-h6-medium text-primary">
          {title}
        </h4>
        {description && <p className="text-body-xs-regular text-tertiary">{description}</p>}
      </div>
      {children}
    </section>
  );
}
