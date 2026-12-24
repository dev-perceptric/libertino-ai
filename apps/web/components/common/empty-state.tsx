/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React from "react";

// ui
import type { EmptyStateAssetKey } from "@plane/blocks/empty-state";
import { FIGURE_BY_ASSET, HairlineFigure } from "@plane/blocks/empty-state";
import { Button } from "@makeplane/propel/components/button";

type Props = {
  title: string;
  description?: React.ReactNode;
  assetKey: EmptyStateAssetKey;
  primaryButton?: {
    icon?: any;
    text: string;
    onClick: () => void;
  };
  secondaryButton?: React.ReactNode;
  disabled?: boolean;
};

export function EmptyState({ title, description, assetKey, primaryButton, secondaryButton, disabled = false }: Props) {
  return (
    <div className={`flex h-full w-full items-center justify-center`}>
      <div className="flex w-full flex-col items-center text-center">
        <HairlineFigure name={FIGURE_BY_ASSET[assetKey]} className="w-48" />
        <h6 className="mt-6 mb-3 text-h5-semibold sm:mt-8">{title}</h6>
        {description && <p className="mb-7 px-5 text-tertiary sm:mb-8">{description}</p>}
        <div className="flex items-center gap-4">
          {primaryButton && (
            <Button
              variant="primary"
              size="sm"
              stretch="auto"
              label={primaryButton.text}
              icon={primaryButton.icon}
              iconPosition="start"
              onClick={primaryButton.onClick}
              disabled={disabled}
            />
          )}
          {secondaryButton}
        </div>
      </div>
    </div>
  );
}
