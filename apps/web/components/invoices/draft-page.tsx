/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerHeaderContent,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { useElementWidth } from "@/hooks/use-element-width";
import { invoiceService } from "@/hooks/use-invoices";
// local imports
import { DraftFacts } from "./draft-facts";
import { DraftLines } from "./draft-lines";
import { DraftNotes } from "./draft-notes";
import { DraftSide } from "./draft-side";
import { EditableText } from "./editable-text";
import { InvoiceDocument } from "./invoice-document";
import type { TDraft } from "./use-draft";

// The document needs this much next to the side panel
const SIDE_MIN_WIDTH = 940;

/** A draft looks like the invoice it becomes, and everything on it that can change is a field. */
export function DraftPage({ draft }: { draft: TDraft }) {
  const { workspaceSlug, invoice, save } = draft;
  // states
  const [isSideOpen, setIsSideOpen] = useState(false);
  // hooks
  const { ref, width } = useElementWidth();
  const { t } = useTranslation();
  // derived values
  const canEdit = invoice.can_edit && invoice.state === "draft";
  const isWide = width === undefined || width >= SIDE_MIN_WIDTH;

  return (
    <div ref={ref} className="flex flex-col gap-4">
      <DraftNotes draft={draft} />
      {canEdit && !isWide && (
        <span className="self-start">
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("invoices.side.open")}
            onClick={() => setIsSideOpen(true)}
          />
        </span>
      )}
      <div className="flex items-start gap-8">
        <div className="w-full max-w-4xl min-w-0 flex-1">
          <InvoiceDocument
            isDraft
            content={invoice.content}
            style={invoice.style}
            slots={
              canEdit
                ? {
                    facts: <DraftFacts draft={draft} />,
                    // A credit note follows its invoice
                    lines: invoice.kind === "invoice" ? <DraftLines draft={draft} /> : undefined,
                    note: (
                      <EditableText
                        label={t("invoices.edit.note")}
                        value={invoice.note}
                        placeholder={t("invoices.edit.note_placeholder")}
                        maxLength={2000}
                        onSave={(note) =>
                          save((version) =>
                            invoiceService.update(workspaceSlug, invoice.id, { note, version }, today())
                          )
                        }
                      />
                    ),
                  }
                : undefined
            }
          />
        </div>
        {canEdit && isWide && (
          <aside aria-label={t("invoices.side.title")} className="w-72 shrink-0">
            <DraftSide draft={draft} />
          </aside>
        )}
      </div>
      <Drawer
        open={isSideOpen && !isWide}
        swipeDirection="right"
        onOpenChange={(open) => {
          if (!open) setIsSideOpen(false);
        }}
      >
        <DrawerPanel variant="overlay" side="end" size="md" backdrop>
          <DrawerHeader>
            <DrawerHeaderContent>
              <DrawerTitle>{t("invoices.side.title")}</DrawerTitle>
            </DrawerHeaderContent>
            <DrawerHeaderActions side="end">
              <DrawerClose
                render={
                  <IconButton variant="ghost" size="md" aria-label={t("close")} icon={<Icon icon={CloseOutline} />} />
                }
              />
            </DrawerHeaderActions>
          </DrawerHeader>
          <DrawerBody tabIndex={0}>
            <DraftSide draft={draft} />
          </DrawerBody>
        </DrawerPanel>
      </Drawer>
      {draft.dialog}
    </div>
  );
}
