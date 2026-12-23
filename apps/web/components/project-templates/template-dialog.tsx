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
import { Fieldset } from "@makeplane/propel/components/fieldset";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProjectTemplate, TProjectTemplateChanges, TProjectTemplateKind } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// services
import { ProjectTemplatesService } from "@/services/project-templates.service";

const templatesService = new ProjectTemplatesService();

const KINDS: readonly TProjectTemplateKind[] = ["client", "internal"];

type Props = {
  workspaceSlug: string;
  template: TProjectTemplate;
  onClose: () => void;
  onSaved: () => void;
};

type TErrors = { name?: string; roles?: Readonly<Record<string, string>> };

function TemplateForm(props: Props) {
  const { workspaceSlug, template, onClose, onSaved } = props;
  // states
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description);
  const [kind, setKind] = useState(template.kind);
  const [roles, setRoles] = useState(template.roles);
  const [movesWeekends, setMovesWeekends] = useState(template.moves_weekends);
  const [errors, setErrors] = useState<TErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // plane hooks
  const { t } = useTranslation();

  /** Starters follow the reader's language until their texts are changed, so what's the same isn't sent. */
  const getChanges = (): TProjectTemplateChanges => {
    const cleanRoles = roles.map((role) => ({ ...role, name: role.name.trim() }));
    const hasNewRoles = cleanRoles.some((role, index) => role.name !== template.roles[index]?.name);
    return {
      ...(name.trim() !== template.name ? { name: name.trim() } : {}),
      ...(description.trim() !== template.description ? { description: description.trim() } : {}),
      ...(kind !== template.kind ? { kind } : {}),
      ...(movesWeekends !== template.moves_weekends ? { moves_weekends: movesWeekends } : {}),
      ...(hasNewRoles ? { roles: cleanRoles } : {}),
    };
  };

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const nameless = roles.filter((role) => !role.name.trim());
    if (!name.trim() || nameless.length) {
      const roleError = t("project_templates.edit.role_required");
      setErrors({
        name: name.trim() ? undefined : t("project_templates.save.name_required"),
        roles: Object.fromEntries(nameless.map(({ id }) => [id, roleError])),
      });
      return;
    }
    const changes = getChanges();
    if (!Object.keys(changes).length) {
      onClose();
      return;
    }
    setIsSubmitting(true);
    try {
      await templatesService.change(workspaceSlug, template.id, changes);
      setToast({ type: "success", title: t("project_templates.edit.saved") });
      onSaved();
    } catch (error) {
      showErrorToast(t("project_templates.edit.not_saved"), error, t("client_portal.common.try_again"));
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("project_templates.edit.title")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              label={t("project_templates.edit.name")}
              required
              maxLength={255}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors((current) => ({ ...current, name: undefined }));
              }}
              error={errors.name}
            />
            <TextAreaField
              size="lg"
              name="description"
              label={t("project_templates.edit.description")}
              placeholder={t("project_templates.edit.description_placeholder")}
              autoResize
              rows={2}
              maxRows={6}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <SelectField<TProjectTemplateKind>
              size="lg"
              label={t("project_templates.edit.kind")}
              options={KINDS.map((value) => ({ value, label: t(`project_templates.kind.${value}`) }))}
              value={kind}
              onValueChange={(value) => value && setKind(value)}
            />
            {roles.length > 0 && (
              <Fieldset bordered={false} legend={t("project_templates.edit.roles")} legendSize="lg">
                <div className="flex flex-col gap-2">
                  {roles.map((role, index) => (
                    <InputField
                      key={role.id}
                      size="lg"
                      orientation="vertical"
                      autoComplete="off"
                      aria-label={t("project_templates.edit.role", { number: index + 1 })}
                      maxLength={80}
                      value={role.name}
                      onChange={(e) => {
                        const newName = e.target.value;
                        setRoles((current) =>
                          current.map((row) => (row.id === role.id ? { id: row.id, name: newName } : row))
                        );
                        setErrors((current) => ({ ...current, roles: { ...current.roles, [role.id]: "" } }));
                      }}
                      error={errors.roles?.[role.id] || undefined}
                    />
                  ))}
                </div>
              </Fieldset>
            )}
            <SwitchField
              size="lg"
              switchSize="sm"
              label={t("project_templates.save.moves_weekends")}
              checked={movesWeekends}
              onCheckedChange={setMovesWeekends}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("project_templates.edit.save")}
          loading={isSubmitting}
        />
      </DialogActions>
    </form>
  );
}

/** Changes what a template is called and how it works. What's inside comes from saving a project again. */
export function TemplateDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="md">
        <TemplateForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
