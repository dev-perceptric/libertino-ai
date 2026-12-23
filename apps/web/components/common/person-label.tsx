/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { getFileURL } from "@plane/utils";

/** Someone's picture and name, for lists the server sends with names already in them. */
export function PersonLabel(props: { name: string; avatarUrl: string | null }) {
  const { name, avatarUrl } = props;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span aria-hidden="true" className="shrink-0">
        <Avatar size="sm" src={getFileURL(avatarUrl ?? "")} alt="" fallback={name.charAt(0)} />
      </span>
      <span className="truncate text-body-xs-medium text-primary">{name}</span>
    </span>
  );
}
