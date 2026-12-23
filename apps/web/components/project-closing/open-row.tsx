/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId } from "react";
// plane imports
import { Switch } from "@makeplane/propel/components/switch";
import { useTranslation } from "@plane/i18n";
import type { TProjectOpenWork } from "@plane/types";

type Props = {
  work: TProjectOpenWork;
  isResolved: boolean;
  onResolve: (isResolved: boolean) => void;
};

/** One kind of work that's still open, and what closing the project can do about it. */
export function OpenRow(props: Props) {
  const { work, isResolved, onResolve } = props;
  const titleId = useId();
  const resolveId = useId();
  // plane hooks
  const { t } = useTranslation();

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-subtle bg-layer-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col items-start gap-1">
        <span id={titleId} className="text-body-md-medium text-primary">
          {t(`${work.text_key}.title`, { count: work.count })}
        </span>
        <a
          href={work.url}
          target="_blank"
          rel="noreferrer"
          aria-describedby={titleId}
          className="rounded-sm text-body-xs-regular text-accent-primary underline underline-offset-2 hover:no-underline pointer-coarse:py-1"
        >
          {t("project_closing.see_them")}
        </a>
      </div>
      {work.can_resolve && (
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-body-sm-regular text-secondary pointer-coarse:min-h-6">
          <Switch
            size="md"
            checked={isResolved}
            aria-labelledby={`${resolveId} ${titleId}`}
            onCheckedChange={onResolve}
          />
          <span id={resolveId}>{t(`${work.text_key}.resolve`)}</span>
        </label>
      )}
    </li>
  );
}
