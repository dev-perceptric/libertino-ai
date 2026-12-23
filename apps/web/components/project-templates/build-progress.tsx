/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { LinearProgress } from "@makeplane/propel/components/linear-progress";
import { useTranslation } from "@plane/i18n";

type Props = {
  name: string;
  done: number;
  total: number;
};

/** How far a new project is. */
export function BuildProgress(props: Props) {
  const { name, done, total } = props;
  // plane hooks
  const { t } = useTranslation();
  const title = t("project_templates.build.working", { name });

  return (
    <div className="flex flex-col gap-6 text-center">
      <h2 className="text-h2-semibold break-words text-primary">{title}</h2>
      <div className="flex flex-col gap-2">
        <LinearProgress
          aria-label={title}
          value={done}
          max={Math.max(1, total)}
          size="md"
          variant="brand"
          showValue={false}
        />
        <p className="text-body-sm-regular text-secondary tabular-nums">
          {t("project_templates.build.progress", { done, total })}
        </p>
      </div>
      <p className="text-body-md-regular text-tertiary">{t("project_templates.build.can_close")}</p>
    </div>
  );
}
