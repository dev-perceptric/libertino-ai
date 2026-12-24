/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// local imports
import { EmptyStateActionButton } from "./action-button";
import { cn } from "@plane/utils";
import type { Align } from "../utils/placement";
import type { EmptyStateAssetKey } from "./figures/figure-by-asset";
import { FIGURE_BY_ASSET } from "./figures/figure-by-asset";
import { HairlineFigure } from "./figures/hairline-figure";
import type { ActionButton } from "./types";

export type EmptyStateDetailedProps = {
  title?: string;
  actions?: ActionButton[];
  className?: string;
  rootClassName?: string;
  description?: string;
  assetKey?: EmptyStateAssetKey;
  align?: Align;
  customButton?: ReactNode;
};

export function EmptyStateDetailed({
  assetKey,
  title,
  description,
  actions,
  className,
  rootClassName,
  customButton,
  align = "start",
}: EmptyStateDetailedProps) {
  return (
    <div className={cn("flex size-full items-center justify-center", rootClassName)}>
      <div
        className={cn(
          "flex size-full max-w-[25rem] flex-col justify-center gap-6 text-left",
          {
            "items-center text-center": align === "center",
          },
          className
        )}
      >
        {assetKey && (
          // The drawings have air around them, so at the start they move out to line up with the text.
          <HairlineFigure name={FIGURE_BY_ASSET[assetKey]} className={cn("w-48", { "-ml-5": align === "start" })} />
        )}

        <div
          className={cn("flex flex-col gap-4", {
            "items-center": align === "center",
          })}
        >
          {(title || description) && (
            <div className="flex flex-col gap-2">
              {title && <h3 className="text-h6-semibold leading-7 text-primary">{title}</h3>}
              {description && <p className="text-body-xs-regular leading-5 text-tertiary">{description}</p>}
            </div>
          )}

          {customButton
            ? customButton
            : actions &&
              actions.length > 0 && (
                <div className="flex flex-col gap-4 sm:flex-row">
                  {actions.map((action) => (
                    // propel: old `xl` (32px) is Propel's `lg`
                    <EmptyStateActionButton key={action.label} action={action} size="lg" />
                  ))}
                </div>
              )}
        </div>
      </div>
    </div>
  );
}

EmptyStateDetailed.displayName = "EmptyStateDetailed";
