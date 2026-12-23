/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";

const SHOWN_AT_FIRST = 20;
const SEARCH_FROM = 10;

type Props<TPerson> = {
  people: readonly TPerson[];
  searchLabel: string;
  children: (person: TPerson) => ReactNode;
};

/** A row per person. With a big team it gets a search field and starts with the first twenty. */
export function PeopleList<TPerson extends { user_id: string; name: string }>(props: Props<TPerson>) {
  const { people, searchLabel, children } = props;
  // states
  const [query, setQuery] = useState("");
  const [showsAll, setShowsAll] = useState(false);
  // hooks
  const { t } = useTranslation();
  // derived values
  const wanted = query.trim().toLocaleLowerCase();
  const found = people.filter(({ name }) => name.toLocaleLowerCase().includes(wanted));
  const shown = showsAll ? found : found.slice(0, SHOWN_AT_FIRST);

  return (
    <div className="flex flex-col gap-3">
      {people.length > SEARCH_FROM && (
        <div className="w-full sm:w-64">
          <InputField
            size="lg"
            orientation="vertical"
            type="search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}
      {shown.length > 0 ? (
        <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
          {shown.map((person) => (
            <li key={person.user_id}>{children(person)}</li>
          ))}
        </ul>
      ) : (
        <p role="status" className="py-4 text-body-xs-regular text-tertiary">
          {t("common.search.no_matches_found")}
        </p>
      )}
      {found.length > shown.length && (
        <span className="self-start">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("working_hours.show_more", { count: found.length })}
            onClick={() => setShowsAll(true)}
          />
        </span>
      )}
    </div>
  );
}
