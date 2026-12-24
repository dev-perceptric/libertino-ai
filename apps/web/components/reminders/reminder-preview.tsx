/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// local imports
import { useReminderExample } from "./helper";

/** The email as a client could get it, with a made-up invoice in it. */
export function ReminderPreview(props: { days: number; subject: string; text: string }) {
  const { days, subject, text } = props;
  // hooks
  const fillIn = useReminderExample();

  return (
    <div className="flex flex-col gap-1 rounded-md bg-layer-2 p-3">
      <p className="text-body-xs-semibold break-words text-primary">{fillIn(subject, days)}</p>
      <p className="text-body-xs-regular break-words whitespace-pre-wrap text-secondary">{fillIn(text, days)}</p>
    </div>
  );
}
