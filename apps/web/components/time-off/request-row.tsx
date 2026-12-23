/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffRequest } from "@plane/types";
// local imports
import { STATE_BADGES, useAmount, useDays, useKindName } from "./helper";
import { KindIcon } from "./kind-icon";

type Props = {
  request: TTimeOffRequest;
  /** Opens it next to the list. */
  href: string;
  showsPerson?: boolean;
  /** Below the row, such as what to do next. */
  children?: ReactNode;
};

/** One request in a list. */
export function RequestRow(props: Props) {
  const { request, href, showsPerson, children } = props;
  // hooks
  const { t } = useTranslation();
  const getName = useKindName();
  const getAmount = useAmount();
  const { formatDays } = useDays();
  // derived values
  const { kind, person, state } = request;
  const days = formatDays(request);

  return (
    <li className="flex flex-col">
      <Link
        href={href}
        className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-layer-transparent-hover focus-visible:ring-2 focus-visible:ring-accent-strong focus-visible:ring-inset"
      >
        <KindIcon kind={kind} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-body-sm-medium break-words text-primary">
            {showsPerson ? `${person.name}, ${days}` : days}
          </span>
          <span className="text-body-xs-regular break-words text-tertiary">
            {[getName(kind), getAmount(request.amount, kind.unit)].join(" · ")}
          </span>
        </span>
        <Badge variant={STATE_BADGES[state]} size="sm" label={t(`time_off.states.${state}`)} />
      </Link>
      {children}
    </li>
  );
}
