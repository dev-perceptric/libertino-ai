/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Command } from "cmdk";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { IWorkspaceSearchResults } from "@plane/types";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
// helpers
import { PowerKModalCommandItem } from "./command-item";
import { POWER_K_SEARCH_RESULTS_GROUPS_MAP } from "./search-results-map";

type Props = {
  closePalette: () => void;
  results: IWorkspaceSearchResults;
  /** What these are the results of. */
  query: string;
};

export const PowerKModalSearchResults = observer(function PowerKModalSearchResults(props: Props) {
  const { closePalette, results, query } = props;
  // router
  const router = useAppRouter();
  const { projectId: routerProjectId } = useParams();
  // hooks
  const { t } = useTranslation();
  // derived values
  const projectId = routerProjectId?.toString();

  return (
    <>
      {Object.keys(results.results).map((key) => {
        const section = results.results[key as keyof typeof results.results];
        const currentSection = POWER_K_SEARCH_RESULTS_GROUPS_MAP[key as keyof typeof POWER_K_SEARCH_RESULTS_GROUPS_MAP];

        if (!currentSection) return null;
        if (!section || section.length <= 0) return null;

        return (
          <Command.Group
            key={key}
            heading={currentSection.i18n_title ? t(currentSection.i18n_title) : currentSection.title}
          >
            {section.map((item) => {
              let value = `${key}-${item?.id}-${item.name}`;

              if ("project__identifier" in item) {
                value = `${value}-${item.project__identifier}`;
              }

              if ("sequence_id" in item) {
                value = `${value}-${item.sequence_id}`;
              }

              // The server also looks at what isn't on screen, such as an email address. Without the words in here, the
              // list would hide what it found that way
              if ("detail" in item) {
                value = `${key}-${query}-${item.id}-${item.name}`;
              }

              return (
                <PowerKModalCommandItem
                  key={item.id}
                  label={currentSection.itemName(item)}
                  tooltipContent={item.name}
                  icon={currentSection.icon}
                  iconNode={currentSection.iconNode?.(item)}
                  onSelect={() => {
                    closePalette();
                    router.push(currentSection.path(item, projectId));
                  }}
                  value={value}
                />
              );
            })}
          </Command.Group>
        );
      })}
    </>
  );
});
