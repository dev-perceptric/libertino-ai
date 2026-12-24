/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// local imports
import type { TReminderAbout } from "./helper";
import { useReminderText } from "./helper";

type Props = {
  days: number;
  subject: string;
  text: string;
  /** The one it's about. Without it, a made-up one */
  invoice?: TReminderAbout;
};

/** The email as a client gets it. */
export function ReminderPreview(props: Props) {
  const { days, subject, text, invoice } = props;
  // hooks
  const fillIn = useReminderText(invoice);

  return (
    <div className="flex flex-col gap-1 rounded-md bg-layer-2 p-3">
      <p className="text-body-xs-semibold break-words text-primary">{fillIn(subject, days)}</p>
      <p className="text-body-xs-regular break-words whitespace-pre-wrap text-secondary">{fillIn(text, days)}</p>
    </div>
  );
}
