/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent } from "react";
import { Autocomplete as BaseAutocomplete } from "@base-ui/react/autocomplete";
// plane imports
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteItem,
  AutocompleteList,
} from "@makeplane/propel/components/autocomplete";
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLinePayload, TLineSuggestion } from "@plane/types";
// hooks
import { useLineSuggestions } from "@/hooks/use-budgets";
// helpers
import { getDigits } from "@/helpers/currency.helper";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { useMoney, useNumbers } from "../helper";
import { readPastedLines } from "../numbers";
import type { TBudgetChanges } from "../use-budget-changes";

const budgetService = new BudgetService();

type Props = {
  workspaceSlug: string;
  budget: TBudgetDetail;
  changes: TBudgetChanges;
  inputRef: React.RefObject<HTMLInputElement | null>;
  /** Someone wants to fill in the line they just made */
  onContinue: (lineId: string) => void;
};

/** The empty row at the bottom: type a name, or paste rows from a spreadsheet. */
export function NewLine(props: Props) {
  const { workspaceSlug, budget, changes, inputRef, onContinue } = props;
  // states
  const [name, setName] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  // refs
  const highlighted = useRef<TLineSuggestion | undefined>(undefined);
  // hooks
  const { data: suggestions } = useLineSuggestions(workspaceSlug, budget.id);
  const { separators } = useNumbers();
  const formatMoney = useMoney();
  const { t } = useTranslation();

  const add = async (rows: TBudgetLinePayload[]) => {
    const section_id = budget.sections.at(-1)?.id ?? null;
    const before = new Set(budget.lines.map(({ id }) => id));
    setIsSaving(true);
    setIsOpen(false);
    const saved = await changes.run((params) =>
      budgetService.addLines(
        workspaceSlug,
        budget.id,
        rows.map((row) => ({ ...row, section_id })),
        params
      )
    );
    setIsSaving(false);
    return saved?.lines.filter(({ id }) => !before.has(id));
  };

  const addNamed = async (picked?: TLineSuggestion) => {
    const typed = (picked?.name ?? name).trim();
    if (!typed || isSaving) return undefined;
    const suggestion = picked ?? suggestions?.find((item) => item.name.toLowerCase() === typed.toLowerCase());
    setName("");
    const added = await add([
      {
        name: typed,
        kind_id: suggestion?.kind_id ?? null,
        ...(suggestion?.unit === "piece"
          ? { billing: "fixed", unit: "piece", quantity: "1", price: suggestion.price }
          : {
              billing: "hours",
              unit: suggestion?.unit ?? "hour",
              quantity: null,
              // Left out: the client's hourly rate
              ...(suggestion?.price ? { price: suggestion.price } : {}),
            }),
      },
    ]);
    // It wasn't saved, so nobody has to type it again
    if (!added) setName((current) => current || typed);
    return added?.at(-1)?.id;
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void addNamed(highlighted.current);
    } else if (e.key === "Tab" && !e.shiftKey && name.trim()) {
      e.preventDefault();
      void addNamed(highlighted.current).then((id) => id && onContinue(id));
    }
  };

  const handlePaste = async (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text/plain");
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const rows = readPastedLines(text, separators);
    if (rows.length === 0) return;
    const digits = getDigits(budget.currency);
    const added = await add(
      rows.map(({ name: rowName, quantity, price: pasted }) => {
        const price = pasted === undefined ? undefined : Number(pasted).toFixed(digits);
        if (quantity === undefined && price !== undefined)
          return { name: rowName, billing: "fixed", unit: "piece", quantity: "1", price };
        return {
          name: rowName,
          billing: "hours",
          unit: "hour",
          quantity: quantity ?? null,
          // Left out: the client's hourly rate
          price,
        };
      })
    );
    if (added) setToast({ type: "success", title: t("budgets.line.pasted", { count: added.length }) });
  };

  return (
    <div className="flex flex-col gap-1 py-1.5">
      <div className="flex items-center gap-2 pe-2">
        <Autocomplete<TLineSuggestion>
          items={suggestions ?? []}
          open={isOpen}
          onOpenChange={(open) => setIsOpen(open)}
          value={name}
          onValueChange={(value) => setName(value)}
          onItemHighlighted={(item) => {
            highlighted.current = item;
          }}
          itemToStringValue={(item) => item.name}
          openOnInputClick
        >
          <BaseAutocomplete.Input
            ref={inputRef}
            data-cell="new"
            aria-label={t("budgets.line.add")}
            placeholder={t("budgets.line.add")}
            maxLength={200}
            onKeyDown={handleKeyDown}
            onPaste={(e) => void handlePaste(e)}
            className="h-10 w-full max-w-md min-w-0 rounded-sm bg-transparent px-3 text-body-xs-regular text-primary -outline-offset-2 outline-none placeholder:text-placeholder focus:outline-2 focus:outline-accent-strong focus:outline-solid"
          />
          {Boolean(suggestions?.length) && (
            <AutocompleteContent>
              <AutocompleteList>
                {(item: TLineSuggestion) => (
                  <AutocompleteItem
                    key={`${item.name}-${item.unit}-${item.price}`}
                    value={item}
                    size="md"
                    onClick={() => void addNamed(item)}
                  >
                    <span className="flex w-full items-center justify-between gap-4">
                      <span className="truncate">{item.name}</span>
                      {item.price && (
                        <span className="shrink-0 text-tertiary tabular-nums">
                          {formatMoney(item.price, budget.currency)}
                        </span>
                      )}
                    </span>
                  </AutocompleteItem>
                )}
              </AutocompleteList>
            </AutocompleteContent>
          )}
        </Autocomplete>
        {(name.trim() || isSaving) && (
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("budgets.line.add")}
            loading={isSaving}
            onClick={() => void addNamed().then(() => inputRef.current?.focus())}
          />
        )}
      </div>
      <p className="px-3 text-caption-md-regular text-tertiary max-sm:hidden">{t("budgets.line.add_hint")}</p>
    </div>
  );
}
