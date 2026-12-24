/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBudgetProfit } from "@plane/types";
// components
import { Warning } from "@/components/time-off/preview-lines";
// local imports
import { CostDialog } from "./cost-dialog";

type TPerson = TBudgetProfit["people_without_cost"][number];

/** Their time counts as zero until someone says what they cost, which can be done right here. */
export function PeopleWithoutCost(props: { workspaceSlug: string; people: TPerson[] }) {
  const { workspaceSlug, people } = props;
  const [shown, setShown] = useState<TPerson | undefined>();
  const [isOpen, setIsOpen] = useState(false);
  const { t } = useTranslation();

  return (
    <>
      {people.length > 0 && (
        <div className="flex flex-col gap-1">
          <Warning text={t("profit.no_cost", { count: people.length })} />
          <ul className="flex flex-wrap gap-x-3 pl-5">
            {people.map((person) => (
              <li key={person.user_id}>
                <button
                  type="button"
                  className="min-h-6 rounded-sm text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
                  onClick={() => {
                    setShown(person);
                    setIsOpen(true);
                  }}
                >
                  {person.name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {shown && (
        <CostDialog
          workspaceSlug={workspaceSlug}
          userId={shown.user_id}
          name={shown.name}
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
        />
      )}
    </>
  );
}
