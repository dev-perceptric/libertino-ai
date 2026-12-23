/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
// local imports
import { MAX_NAME } from "./content";

type Props = { name: string; isOpen: boolean; isBusy: boolean; onClose: () => void };

type RenameProps = Props & { onRename: (name: string) => void };

function RenameForm(props: RenameProps) {
  const { name, isBusy, onClose, onRename } = props;
  // states
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string>();
  // plane hooks
  const { t } = useTranslation();

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const newName = value.trim();
    if (!newName) {
      setError(t("automation_rules.builder.name_required"));
      return;
    }
    onRename(newName);
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("automation_rules.rename.title")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <InputField
            size="lg"
            orientation="vertical"
            label={t("automation_rules.rename.name")}
            maxLength={MAX_NAME}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(undefined);
            }}
            error={error}
          />
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("automation_rules.action.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("automation_rules.action.save")}
          loading={isBusy}
        />
      </DialogActions>
    </form>
  );
}

export function RenameDialog(props: RenameProps) {
  const { isOpen, onClose } = props;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm">
        <RenameForm {...props} />
      </DialogContent>
    </Dialog>
  );
}

export function DeleteRuleDialog(props: Props & { onDelete: () => void }) {
  const { name, isOpen, isBusy, onClose, onDelete } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <ConfirmDialog
      isOpen={isOpen}
      title={t("automation_rules.delete.title", { name })}
      content={t("automation_rules.delete.description")}
      primaryButtonText={{
        loading: t("client_portal.common.removing"),
        default: t("automation_rules.action.delete"),
      }}
      secondaryButtonText={t("automation_rules.delete.keep")}
      isSubmitting={isBusy}
      handleClose={onClose}
      handleSubmit={onDelete}
    />
  );
}

export function TakeOverDialog(props: Props & { onTakeOver: () => void }) {
  const { name, isOpen, isBusy, onClose, onTakeOver } = props;
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const label = t("automation_rules.action.take_over");

  return (
    <ConfirmDialog
      variant="primary"
      isOpen={isOpen}
      title={t("automation_rules.take_over.title", { name })}
      content={t("automation_rules.take_over.description")}
      primaryButtonText={{ loading: label, default: label }}
      secondaryButtonText={t("automation_rules.action.cancel")}
      isSubmitting={isBusy}
      handleClose={onClose}
      handleSubmit={onTakeOver}
    />
  );
}
