/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { EmptyStateActionButton } from "./action-button";
import { cn } from "@plane/utils";
import type { Align } from "../utils/placement";
import type { EmptyStateAssetKey } from "./figures/figure-by-asset";
import { FIGURE_BY_ASSET } from "./figures/figure-by-asset";
import { HairlineFigure } from "./figures/hairline-figure";
import type { ActionButton } from "./types";

export type EmptyStateCompactProps = {
  title?: string;
  actions?: ActionButton[];
  className?: string;
  rootClassName?: string;
  description?: string;
  assetKey?: EmptyStateAssetKey;
  align?: Align;
  customButton?: ReactNode;
};

export function EmptyStateCompact({
  assetKey,
  title,
  description,
  actions,
  className,
  rootClassName,
  align = "center",
  customButton,
}: EmptyStateCompactProps) {
  const rootAlignClasses = align === "center" ? "items-center" : "items-start";
  const containerAlignClasses = align === "center" ? "items-center text-center" : "items-start text-left";

  return (
    <div className={cn("flex size-full items-center justify-center", rootAlignClasses, rootClassName)}>
      <div
        className={cn("flex size-full max-w-[25rem] flex-col justify-center gap-3", containerAlignClasses, className)}
      >
        {assetKey && <HairlineFigure name={FIGURE_BY_ASSET[assetKey]} />}

        <div className="flex flex-col gap-4">
          {title && description ? (
            <div className="flex flex-col gap-2">
              {title && <h3 className="text-h6-semibold leading-7 text-primary">{title}</h3>}
              {description && <p className="text-body-xs-regular leading-5 text-tertiary">{description}</p>}
            </div>
          ) : (
            title && <p className="text-body-xs-regular leading-5 text-tertiary">{title}</p>
          )}

          {customButton
            ? customButton
            : actions &&
              actions.length > 0 && (
                <div
                  className={cn("flex flex-col gap-4 sm:flex-row", {
                    "justify-center": align === "center",
                  })}
                >
                  {actions.map((action) => (
                    <EmptyStateActionButton key={action.label} action={action} size="md" />
                  ))}
                </div>
              )}
        </div>
      </div>
    </div>
  );
}

EmptyStateCompact.displayName = "EmptyStateCompact";
