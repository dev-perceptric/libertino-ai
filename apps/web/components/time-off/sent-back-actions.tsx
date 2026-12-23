/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffRequest } from "@plane/types";
// local imports
import { RequestDialog } from "./request-dialog";

/** Why a request came back, and the way to send it again. */
export function SentBackActions(props: { workspaceSlug: string; request: TTimeOffRequest }) {
  const { workspaceSlug, request } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();

  return (
    <div className="flex flex-col items-start gap-3 px-4 pb-4 md:pl-15">
      {request.answer?.note && (
        <p className="text-body-xs-regular break-words whitespace-pre-line text-primary">
          {request.answer.by
            ? t("time_off.answer.note_by", { name: request.answer.by, note: request.answer.note })
            : request.answer.note}
        </p>
      )}
      {request.can.change && (
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("time_off.mine.send_again")}
          onClick={() => setIsOpen(true)}
        />
      )}
      <RequestDialog workspaceSlug={workspaceSlug} request={request} isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </div>
  );
}
