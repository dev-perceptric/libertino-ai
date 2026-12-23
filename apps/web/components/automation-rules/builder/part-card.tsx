/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// local imports
import { getPartId } from "../notes";

type Props = {
  part: string;
  title: string;
  description?: string;
  children: ReactNode;
};

/** One part of the rule: where, when, if or then. */
export function PartCard(props: Props) {
  const { part, title, description, children } = props;
  // derived values
  const id = getPartId(part);

  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex scroll-mt-4 flex-col gap-4 rounded-lg border border-subtle bg-surface-1 p-4"
    >
      <div className="flex flex-col gap-0.5">
        <h3 id={`${id}-title`} className="text-h6-medium text-primary">
          {title}
        </h3>
        {description && <p className="text-body-xs-regular text-tertiary">{description}</p>}
      </div>
      {children}
    </section>
  );
}

/** Says what a part still needs. */
export function PartError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-body-xs-regular text-danger-primary">
      {children}
    </p>
  );
}
