/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// utils
import type { EmptyStateAssetKey } from "@plane/blocks/empty-state";
import { FIGURE_BY_ASSET, HairlineFigure } from "@plane/blocks/empty-state";
import { cn } from "@plane/utils";

type Props = {
  title: string;
  description?: string;
  assetKey?: EmptyStateAssetKey;
};

const getTitleClassName = (hasDescription: boolean) =>
  cn("font-medium whitespace-pre-line", {
    "text-body-xs-regular text-placeholder": !hasDescription,
    "text-body-md-regular text-tertiary": hasDescription,
  });

export const SimpleEmptyState = observer(function SimpleEmptyState(props: Props) {
  const { title, description, assetKey } = props;

  return (
    <div className="flex flex-col items-center gap-2.5 text-center">
      {assetKey && <HairlineFigure name={FIGURE_BY_ASSET[assetKey]} />}

      <h3 className={getTitleClassName(!!description)}>{title}</h3>

      {description && <p className="text-body-sm-medium whitespace-pre-line text-placeholder">{description}</p>}
    </div>
  );
});
