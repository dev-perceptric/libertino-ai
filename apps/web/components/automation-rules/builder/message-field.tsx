/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent, SyntheticEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { InputField } from "@makeplane/propel/components/input-field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { SuggestionMenu, SuggestionMenuItem } from "@makeplane/propel/components/suggestion-menu";
import type { SuggestionMenuActions } from "@makeplane/propel/components/suggestion-menu";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { AddOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TRuleWord } from "@plane/types";
// local imports
import { useRuleThings } from "../rule-things";
import { checkWords, getTypedWord, TODAY_LATER } from "../words";
import type { TTypedWord } from "../words";

const TODAY = "today";
const MAX_ROWS = 14;

type Props = {
  label: string;
  value: string;
  onChange: (text: string) => void;
  words: TRuleWord[];
  maxLength: number;
  /** Clients read it, so words from the team stay empty. */
  isForClient?: boolean;
  isOneLine?: boolean;
  error?: string;
};

type TField = HTMLInputElement | HTMLTextAreaElement;

/** A text with words that fill themselves in. Type a brace or press "Insert" to pick one. */
export function MessageField(props: Props) {
  const { label, value, onChange, words, maxLength, isForClient = false, isOneLine, error } = props;
  // states
  const [typed, setTyped] = useState<TTypedWord>();
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [caret, setCaret] = useState<number>();
  // refs
  const fieldRef = useRef<TField | null>(null);
  const menuRef = useRef<SuggestionMenuActions>(null);
  const caretRef = useRef(value.length);
  // hooks
  const listId = useId();
  const { t } = useTranslation();
  const { writer } = useRuleThings();
  // derived values
  const options = words.flatMap(({ key }) => [
    { key, label: t(`automation_rules.word.${key}`) },
    ...(key === TODAY ? [{ key: TODAY_LATER.key, label: t(`automation_rules.word.${TODAY_LATER.label}`) }] : []),
  ]);
  const query = typed?.query ?? "";
  const matches = options.filter((word) => word.key.startsWith(query) || word.label.toLowerCase().includes(query));
  const isOpen = Boolean(typed) && Boolean(matches.length);
  const { unknown, elsewhere, hidden } = checkWords(value, words, isForClient);

  // The caret goes after the word that was put in, once the field shows it
  useEffect(() => {
    if (caret === undefined) return;
    fieldRef.current?.focus();
    fieldRef.current?.setSelectionRange(caret, caret);
    caretRef.current = caret;
    setCaret(undefined);
  }, [caret]);

  const insert = (key: string) => {
    const end = caretRef.current;
    const start = typed?.start ?? end;
    const next = `${value.slice(0, start)}{${key}}${value.slice(end)}`;
    setTyped(undefined);
    if (next.length > maxLength) return;
    onChange(next);
    setCaret(start + key.length + "{}".length);
  };

  const handleChange = ({ target }: ChangeEvent<TField>) => {
    const position = target.selectionStart ?? target.value.length;
    caretRef.current = position;
    setTyped(getTypedWord(target.value, position));
    onChange(target.value);
  };

  const handleKeyDown = (event: KeyboardEvent<TField>) => {
    if (!isOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setTyped(undefined);
      return;
    }
    if (menuRef.current?.handleKeyDown(event)) event.preventDefault();
  };

  const shared = {
    ref: (element: TField | null) => {
      fieldRef.current = element;
    },
    size: "lg" as const,
    label,
    maxLength,
    value,
    error,
    placeholder: isOneLine ? undefined : t("automation_rules.then_card.message_placeholder"),
    "aria-autocomplete": "list" as const,
    "aria-controls": isOpen ? listId : undefined,
    "aria-activedescendant": isOpen ? (highlighted ?? undefined) : undefined,
    onChange: handleChange,
    onKeyDown: handleKeyDown,
    onSelect: ({ currentTarget }: SyntheticEvent<TField>) => {
      caretRef.current = currentTarget.selectionStart ?? value.length;
    },
    onBlur: () => setTyped(undefined),
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative">
        {isOneLine ? (
          <InputField orientation="vertical" {...shared} />
        ) : (
          <TextAreaField autoResize maxRows={MAX_ROWS} {...shared} />
        )}
        {isOpen && (
          <div className="absolute top-full left-0 z-20 mt-1 max-h-72 max-w-full overflow-y-auto">
            <SuggestionMenu
              id={listId}
              actionsRef={menuRef}
              aria-label={t("automation_rules.word.list_label")}
              onHighlightChange={setHighlighted}
            >
              {matches.map((word) => (
                <SuggestionMenuItem
                  key={word.key}
                  label={word.label}
                  trailing={<code className="text-caption-md-regular text-tertiary">{`{${word.key}}`}</code>}
                  onClick={() => insert(word.key)}
                />
              ))}
            </SuggestionMenu>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost"
                size="md"
                stretch="auto"
                icon={<Icon icon={AddOutline} />}
                label={t("automation_rules.word.insert")}
              />
            }
          />
          <MenuContent side="bottom" align="start">
            {options.map((word) => (
              <MenuItem key={word.key} label={word.label} onClick={() => insert(word.key)} />
            ))}
          </MenuContent>
        </Menu>
        <div
          role="status"
          className="flex min-w-0 flex-1 flex-col gap-1 pt-1 text-body-xs-regular text-warning-primary"
        >
          {Boolean(hidden.length) && <p>{t("automation_rules.word.not_for_client", { words: writer.list(hidden) })}</p>}
          {Boolean(elsewhere.length) && <p>{t("automation_rules.word.not_here", { words: writer.list(elsewhere) })}</p>}
          {Boolean(unknown.length) && <p>{t("automation_rules.word.unknown", { words: writer.list(unknown) })}</p>}
        </div>
      </div>
    </div>
  );
}
