/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef } from "react";
import { Autocomplete as BaseAutocomplete } from "@base-ui/react/autocomplete";
// plane imports
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteItem,
  AutocompleteList,
} from "@makeplane/propel/components/autocomplete";
import { Field, FieldHelperText, FieldLabel } from "@makeplane/propel/components/field";
import { Icon } from "@makeplane/propel/components/icon";
import { AutocompleteInput, AutocompleteInputGroup } from "@makeplane/propel/elements/autocomplete";
import { AddOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";

export type TClientChoice = { id: string; name: string };

/** What's typed, and the client it stands for. `isNew`: nobody has that name yet. */
export type TPickedClient = { typed: string; id?: string; isNew?: boolean };

type TOption = TClientChoice & { isNew?: boolean };

const NEW_ID = "new";
const MAX_SHOWN = 50;

const normalize = (name: string): string => name.trim().replaceAll("  ", " ").toLocaleLowerCase();

/** What someone means who typed a name and went on without picking: the client with that name, or a new one. */
export const readClient = (picked: TPickedClient, clients: readonly TClientChoice[]): TPickedClient => {
  const wanted = normalize(picked.typed);
  if (picked.id || picked.isNew || !wanted) return picked;
  const same = clients.find(({ name }) => normalize(name) === wanted);
  if (same) return { typed: same.name, id: same.id };
  // With others that look like it, it can be a slip
  const isOnlyOne = !clients.some(({ name }) => normalize(name).includes(wanted));
  return isOnlyOne ? { typed: picked.typed.trim(), isNew: true } : picked;
};

type Props = {
  clients: readonly TClientChoice[];
  value: TPickedClient;
  onChange: (value: TPickedClient) => void;
  error?: string;
  hasFocus?: boolean;
};

/** Search for a client, or type the name of a new one. Enter takes what's highlighted. */
export function ClientField(props: Props) {
  const { clients, value, onChange, error, hasFocus } = props;
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  // hooks
  const { t } = useTranslation();
  // derived values
  const wanted = normalize(value.typed);
  const found = clients.filter(({ name }) => normalize(name).includes(wanted)).slice(0, MAX_SHOWN);
  const isTaken = clients.some(({ name }) => normalize(name) === wanted);
  const options: TOption[] = [
    ...found,
    ...(wanted && !isTaken ? [{ id: NEW_ID, name: value.typed.trim(), isNew: true }] : []),
  ];

  useEffect(() => {
    if (hasFocus) inputRef.current?.focus();
  }, [hasFocus]);
  useEffect(() => {
    if (error) inputRef.current?.focus();
  }, [error]);

  const pick = (option: TOption): void =>
    onChange(option.isNew ? { typed: option.name, isNew: true } : { typed: option.name, id: option.id });

  return (
    <Field name="client" invalid={Boolean(error) || undefined}>
      <Autocomplete<TOption>
        items={options}
        // The list is made here, because the last option is what's typed
        filter={null}
        value={value.typed}
        onValueChange={(typed, { reason }) => {
          if (reason !== "item-press") onChange({ typed });
        }}
        itemToStringValue={(option) => option.name}
        autoHighlight
        openOnInputClick
      >
        <FieldLabel size="lg" inset={false}>
          {t("deals.new_deal.client")}
        </FieldLabel>
        <BaseAutocomplete.InputGroup render={<AutocompleteInputGroup size="lg" />}>
          <BaseAutocomplete.Input
            ref={inputRef}
            render={<AutocompleteInput />}
            placeholder={t("deals.new_deal.client_placeholder")}
            maxLength={80}
          />
        </BaseAutocomplete.InputGroup>
        {options.length > 0 && (
          <AutocompleteContent>
            <AutocompleteList>
              {(option: TOption) => (
                <AutocompleteItem key={option.id} value={option} size="md" onClick={() => pick(option)}>
                  <span className="flex min-w-0 items-center gap-2">
                    {option.isNew && <Icon icon={AddOutline} />}
                    <span className="truncate">
                      {option.isNew ? t("deals.new_deal.add_client", { name: option.name }) : option.name}
                    </span>
                  </span>
                </AutocompleteItem>
              )}
            </AutocompleteList>
          </AutocompleteContent>
        )}
      </Autocomplete>
      <FieldHelperText
        size="lg"
        error={error}
        hint={value.isNew ? t("deals.new_deal.is_new", { name: value.typed }) : undefined}
      />
    </Field>
  );
}
