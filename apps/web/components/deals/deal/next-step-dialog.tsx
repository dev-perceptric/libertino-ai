/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail } from "@plane/types";
// services
import { DealService } from "@/services/deal.service";
// local imports
import { StepForm } from "./step-form";
import { useDealChanges } from "./use-deal-changes";

const dealService = new DealService();

type Props = {
  workspaceSlug: string;
  deal: TDealDetail;
  isOpen: boolean;
  onSaved: () => void;
  onClose: () => void;
};

/** Asks what's next after a step was ticked away from the page of its deal. */
export function NextStepDialog(props: Props) {
  const { workspaceSlug, deal, isOpen, onSaved, onClose } = props;
  // hooks
  const changes = useDealChanges(workspaceSlug, deal.id, onSaved);
  const { t } = useTranslation();

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="md">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{t("deals.steps.whats_next")}</DialogTitle>
              <DialogDescription>{deal.name}</DialogDescription>
            </DialogHeading>
          </DialogHeader>
          <DialogBody>
            <div className="pb-4">
              <StepForm
                deal={deal}
                submitLabel={t("deals.steps.add")}
                cancelLabel={t("deals.steps.nothing")}
                hasFocus
                onSubmit={async (data) => {
                  const isSaved = await changes.run(() => dealService.addStep(workspaceSlug, deal.id, data));
                  if (isSaved) onClose();
                  return isSaved;
                }}
                onCancel={onClose}
              />
            </div>
          </DialogBody>
        </DialogMain>
      </DialogContent>
    </Dialog>
  );
}
