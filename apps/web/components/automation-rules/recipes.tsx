/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TRuleOptions, TRuleRecipe } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useRuleRecipes } from "@/hooks/use-automation-rules";
// local imports
import { RecipeWizard } from "./recipe-wizard";
import { useRuleThings } from "./rule-things";

type Props = {
  projectId?: string;
  options: TRuleOptions | undefined;
};

/** Ready-made rules, grouped by what they're about. */
export const Recipes = observer(function Recipes(props: Props) {
  const { projectId, options } = props;
  // states
  const [picked, setPicked] = useState<TRuleRecipe>();
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { workspaceSlug } = useRuleThings();
  const { data: recipes, error, mutate } = useRuleRecipes(workspaceSlug, projectId, true);

  if (!recipes || !options)
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  if (!recipes.length)
    return (
      <EmptyStateCompact
        assetKey="template"
        title={t("automation_rules.recipe.empty")}
        description={t("automation_rules.recipe.empty_description")}
        rootClassName="rounded-lg border border-subtle bg-surface-1 py-10"
      />
    );

  const groups = [...new Set(recipes.map((recipe) => recipe.about))];

  const handleUse = (recipe: TRuleRecipe) => {
    setPicked(recipe);
    setIsOpen(true);
  };

  return (
    <div className="flex flex-col gap-8">
      {picked && (
        <RecipeWizard
          key={picked.key}
          recipe={picked}
          options={options}
          projectId={projectId}
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
        />
      )}
      {groups.map((about) => (
        <section key={about} className="flex flex-col gap-3" aria-labelledby={`recipes-${about}`}>
          <h4 id={`recipes-${about}`} className="text-body-sm-medium text-secondary">
            {t(`automation_rules.groups.${about}`)}
          </h4>
          <ul className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
            {recipes
              .filter((recipe) => recipe.about === about)
              .map((recipe) => {
                const title = t(`automation_rules.recipes.${recipe.key}.title`);
                return (
                  <li
                    key={recipe.key}
                    className="flex flex-col items-start justify-between gap-4 rounded-lg border border-subtle bg-surface-1 p-4"
                  >
                    <div className="flex w-full flex-col gap-1">
                      <div className="flex items-start justify-between gap-2">
                        <h5 className="text-body-sm-medium text-primary">{title}</h5>
                        {recipe.is_used && (
                          <Badge variant="success" size="sm" label={t("automation_rules.recipe.used")} />
                        )}
                      </div>
                      <p className="text-body-xs-regular text-tertiary">
                        {t(`automation_rules.recipes.${recipe.key}.description`)}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("automation_rules.recipe.use")}
                      aria-label={t("automation_rules.recipe.use_name", { name: title })}
                      onClick={() => handleUse(recipe)}
                    />
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </div>
  );
});
