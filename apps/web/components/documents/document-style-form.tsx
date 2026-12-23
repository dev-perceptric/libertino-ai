/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TDocumentFont, TDocumentLook, TDocumentPageSize, TDocumentStyle } from "@plane/types";
import { getFileURL } from "@plane/utils";
// components
import { AccentColorField } from "@/components/client-portal/team/accent-color-field";
import { showErrorToast } from "@/components/client-portal/team/helper";
// services
import { DocumentService } from "@/services/document.service";
// local imports
import { ChoiceField } from "./choice-field";
import { DocumentPreview } from "./document-preview";

const documentService = new DocumentService();

const MAX_FOOTER_LENGTH = 300;

const FONTS: { value: TDocumentFont; label: string; style: { fontFamily: string } }[] = [
  { value: "inter", label: "Inter", style: { fontFamily: '"Inter Variable", sans-serif' } }, // i18n-ignore: name of a font
  { value: "source_serif", label: "Source Serif", style: { fontFamily: '"Source Serif 4", Georgia, serif' } }, // i18n-ignore: name of a font
];

type Props = {
  workspaceSlug: string;
  style: TDocumentStyle;
  onSaved: (style: TDocumentStyle) => void;
};

function DocumentLogo(props: Pick<Props, "workspaceSlug" | "style">) {
  const { workspaceSlug, style } = props;
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const logo = getFileURL(style.logo_url ?? "");

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-body-sm-medium text-primary">{t("documents.settings.logo")}</p>
      {/* White in both themes, like the paper */}
      <div className="flex min-h-16 items-center rounded-md border border-subtle bg-white px-4 py-3 text-black">
        {logo ? (
          <img src={logo} alt={style.name} className="max-h-10 max-w-40 object-contain" />
        ) : (
          <span className="text-body-md-semibold break-words">{style.name}</span>
        )}
      </div>
      <p className="text-caption-md-regular text-tertiary">
        {logo ? t("documents.settings.logo_description") : t("documents.settings.logo_missing")}{" "}
        <Link href={`/${workspaceSlug}/settings/`} className="text-accent-primary hover:underline">
          {logo ? t("documents.settings.logo_change") : t("documents.settings.logo_add")}
        </Link>
      </p>
    </div>
  );
}

/** How documents look, next to a sample that follows every change. */
export function DocumentStyleForm(props: Props) {
  const { workspaceSlug, style, onSaved } = props;
  // states
  const [look, setLook] = useState<TDocumentLook>({
    accent_color: style.accent_color,
    font: style.font,
    page_size: style.page_size,
    footer: style.footer,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [footerError, setFooterError] = useState<string | undefined>();
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const hasChanges =
    look.accent_color !== style.accent_color ||
    look.font !== style.font ||
    look.page_size !== style.page_size ||
    look.footer.trim() !== style.footer;

  const change = (changes: Partial<TDocumentLook>) => setLook((current) => ({ ...current, ...changes }));

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const footerField = e.currentTarget.elements.namedItem("footer");
    setFooterError(undefined);
    setIsSubmitting(true);
    try {
      onSaved(await documentService.updateStyle(workspaceSlug, { ...look, footer: look.footer.trim() }));
      setToast({ type: "success", title: t("documents.settings.saved") });
    } catch (error) {
      const { field, error: message } = (error ?? {}) as { field?: string; error?: string };
      if (field === "footer") {
        setFooterError(message);
        if (footerField instanceof HTMLTextAreaElement) footerField.focus();
        return;
      }
      showErrorToast(t("documents.settings.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-6">
        <DocumentLogo workspaceSlug={workspaceSlug} style={style} />
        <AccentColorField
          label={t("documents.settings.color")}
          description={t("documents.settings.color_description")}
          defaultChoice={{ label: t("documents.settings.color_portal"), color: style.portal_accent_color }}
          value={look.accent_color}
          onChange={(accent_color) => change({ accent_color })}
        />
        <ChoiceField<TDocumentFont>
          label={t("documents.settings.font")}
          choices={FONTS}
          value={look.font}
          onChange={(font) => change({ font })}
        />
        <ChoiceField<TDocumentPageSize>
          label={t("documents.settings.page_size")}
          choices={[
            { value: "A4", label: "A4" }, // i18n-ignore: name of a paper size
            { value: "LETTER", label: t("documents.settings.page_size_letter") },
          ]}
          value={look.page_size}
          onChange={(page_size) => change({ page_size })}
        />
        <TextAreaField
          size="lg"
          name="footer"
          label={t("documents.settings.footer")}
          description={t("documents.settings.footer_description")}
          autoResize
          rows={3}
          maxRows={8}
          maxLength={MAX_FOOTER_LENGTH}
          value={look.footer}
          error={footerError}
          onChange={(e) => {
            setFooterError(undefined);
            change({ footer: e.target.value });
          }}
        />
        <div className="flex flex-col items-start gap-3">
          <Button
            type="submit"
            variant="primary"
            size="md"
            stretch="auto"
            label={t("client_portal.common.save")}
            loading={isSubmitting}
            disabled={!hasChanges}
          />
          <p className="text-caption-md-regular text-tertiary">{t("documents.settings.sent_stay")}</p>
        </div>
      </form>
      <DocumentPreview workspaceSlug={workspaceSlug} look={look} />
    </div>
  );
}
