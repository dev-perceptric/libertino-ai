/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import type { TPlanPerson, TPlanPlaceholder } from "@plane/types";
import { cn, getFileURL } from "@plane/utils";

type Props = {
  person: TPlanPerson | null;
  placeholder: TPlanPlaceholder | null;
  size: "md" | "lg";
};

const CIRCLES = { md: "size-6 text-caption-sm-medium", lg: "size-8 text-body-xs-medium" } as const;

/** Someone's picture, or a dashed circle for a placeholder, so nobody takes it for a person. */
export function RowPicture(props: Props) {
  const { person, placeholder, size } = props;
  const letter = (person ?? placeholder)?.name.charAt(0) ?? "";

  if (placeholder)
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex shrink-0 items-center justify-center rounded-full border border-dashed text-secondary",
          CIRCLES[size]
        )}
        style={{ borderColor: placeholder.color }}
      >
        {letter}
      </span>
    );
  return (
    <span aria-hidden="true" className="shrink-0">
      <Avatar size={size} src={getFileURL(person?.avatar_url ?? "")} alt="" fallback={letter} />
    </span>
  );
}
