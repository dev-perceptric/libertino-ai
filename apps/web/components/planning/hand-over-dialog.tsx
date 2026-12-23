/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { useTranslation } from "@plane/i18n";
// local imports
import { DAYS_IN_WEEK } from "./helper";

type FormProps = {
  title: string;
  about?: string;
  action: string;
  /** False when something is missing or didn't work, and the dialog stays. */
  onSubmit: () => Promise<boolean>;
  onClose: () => void;
  children: ReactNode;
};

/** A small dialog with one question. */
export function PlanForm(props: FormProps) {
  const { title, about, action, onSubmit, onClose, children } = props;
  // states
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    if (await onSubmit()) onClose();
    else setIsSaving(false);
  };

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{title}</DialogTitle>
            {about && <DialogDescription>{about}</DialogDescription>}
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5 pb-1">{children}</div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button type="submit" variant="primary" size="lg" stretch="auto" label={action} loading={isSaving} />
      </DialogActions>
    </form>
  );
}

type TOption = { id: string; name: string };

type HandOverProps = {
  isOpen: boolean;
  title: string;
  about?: string;
  options: readonly TOption[];
  onSave: (option: TOption) => Promise<boolean>;
  onClose: () => void;
};

function HandOverForm(props: Omit<HandOverProps, "isOpen">) {
  const { title, about, options, onSave, onClose } = props;
  // states
  const [id, setId] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  // hooks
  const { contains } = useFilter();
  const { t } = useTranslation();

  const handleSubmit = async () => {
    const option = options.find((one) => one.id === id);
    if (option) return onSave(option);
    setError(t("planning.form.who_required"));
    return false;
  };

  return (
    <PlanForm
      title={title}
      about={about}
      action={t("planning.change.hand_over")}
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <ComboboxField<string, TOption>
        size="lg"
        label={t("planning.change.hand_over_to")}
        items={[...options]}
        value={id}
        onValueChange={(value) => {
          setId(value);
          setError(undefined);
        }}
        getItemValue={(option) => option.id}
        getItemLabel={(option) => option.name}
        filter={(option, query) => contains(option.name, query)}
        empty={t("common.search.no_matches_found")}
        searchLabel={t("planning.form.find")}
        placeholder={t("planning.form.find")}
        error={error}
      />
    </PlanForm>
  );
}

/** Someone else does it: the picked bookings, or everything of a placeholder. */
export function HandOverDialog(props: HandOverProps) {
  const { isOpen, ...form } = props;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && form.onClose()}>
      <DialogContent size="xs">
        <HandOverForm {...form} />
      </DialogContent>
    </Dialog>
  );
}

type MoveProps = {
  isOpen: boolean;
  onSave: (days: number) => Promise<boolean>;
  onClose: () => void;
};

const DIRECTIONS = { earlier: -1, later: 1 } as const;
type TDirection = keyof typeof DIRECTIONS;

function MoveForm(props: Omit<MoveProps, "isOpen">) {
  const { onSave, onClose } = props;
  // states
  const [days, setDays] = useState(String(DAYS_IN_WEEK));
  const [direction, setDirection] = useState<TDirection>("later");
  const [error, setError] = useState<string | undefined>();
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async () => {
    const count = Number(days);
    if (Number.isInteger(count) && count > 0) return onSave(count * DIRECTIONS[direction]);
    setError(t("planning.change.move_required"));
    return false;
  };

  return (
    <PlanForm
      title={t("planning.change.move")}
      action={t("planning.change.move")}
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <InputField
        size="lg"
        orientation="vertical"
        name="days"
        inputMode="numeric"
        autoComplete="off"
        label={t("planning.change.move_days")}
        value={days}
        error={error}
        onChange={(event) => {
          setDays(event.target.value);
          setError(undefined);
        }}
      />
      <Tabs
        variant="contained"
        stretch="auto"
        value={direction}
        onValueChange={(value) => setDirection(value as TDirection)}
      >
        <TabsList aria-label={t("planning.change.direction")}>
          {Object.keys(DIRECTIONS).map((value) => (
            <Tab key={value} value={value} label={t(`planning.change.${value}`)} />
          ))}
        </TabsList>
      </Tabs>
    </PlanForm>
  );
}

/** The picked bookings some days earlier or later. */
export function MoveDialog(props: MoveProps) {
  const { isOpen, ...form } = props;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && form.onClose()}>
      <DialogContent size="xs">
        <MoveForm {...form} />
      </DialogContent>
    </Dialog>
  );
}
