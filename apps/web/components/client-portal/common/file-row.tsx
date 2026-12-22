/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { LinkOutline } from "@makeplane/propel/icons";
import type { TClientFile, TClientLink } from "@plane/types";
import { convertBytesToSize, getFileExtension } from "@plane/utils";
// components
import { getFileIcon } from "@/components/icons";

type RowProps = {
  icon: ReactNode;
  name: string;
  href?: string;
  detail?: string;
  action?: ReactNode;
};

function AttachedRow(props: RowProps) {
  const { icon, name, href, detail, action } = props;

  const content = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center text-tertiary">{icon}</span>
      <span className="truncate text-body-xs-medium text-secondary">{name}</span>
      {detail && <span className="shrink-0 text-caption-md-regular text-placeholder">{detail}</span>}
    </>
  );

  return (
    <div className="flex h-10 items-center gap-2 rounded-md border border-subtle bg-layer-2 pr-2 pl-3 hover:bg-layer-2-hover">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
        >
          {content}
        </a>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2">{content}</div>
      )}
      {action}
    </div>
  );
}

export function ClientFileRow(props: { file: Pick<TClientFile, "name" | "size">; href?: string; action?: ReactNode }) {
  const { file, href, action } = props;
  return (
    <AttachedRow
      icon={getFileIcon(getFileExtension(file.name), 18)}
      name={file.name}
      href={href}
      detail={file.size ? convertBytesToSize(file.size) : undefined}
      action={action}
    />
  );
}

export function ClientLinkRow(props: { link: TClientLink; action?: ReactNode }) {
  const { link, action } = props;
  return <AttachedRow icon={<LinkOutline className="size-4" />} name={link.title} href={link.url} action={action} />;
}
