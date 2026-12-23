/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";

/** Lines in the shape of the answer, and a word on how long it takes. */
export function AIWaiting(props: { widths?: string[] }) {
  const { widths = ["90%", "100%", "75%", "85%"] } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-body-xs-regular text-tertiary">
        {t("ai_assistant.common.takes_a_moment")}
      </p>
      <Loader className="flex flex-col gap-3" aria-hidden>
        {widths.map((width) => (
          <Loader.Item key={width} height="14px" width={width} />
        ))}
      </Loader>
    </div>
  );
}
