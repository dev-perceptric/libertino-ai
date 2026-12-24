/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TDocumentLook, TDocumentPageSize } from "@plane/types";
import { cn } from "@plane/utils";
// hooks
import { useDocumentPreview } from "@/hooks/use-document-preview";
import useSize from "@/hooks/use-window-size";

/** Tailwind's `lg`. Below it the preview opens in a tab of its own: phones don't show a PDF inside a page. */
const WIDE_SCREEN = 1024;

const SHEET_SHAPES: Record<TDocumentPageSize, string> = {
  A4: "aspect-[210/297]",
  LETTER: "aspect-[8.5/11]",
};

type Props = {
  workspaceSlug: string;
  look: TDocumentLook;
};

/** The sample document, drawn like a real one, with a look that may not be saved yet. */
export function DocumentPreview(props: Props) {
  const { workspaceSlug, look } = props;
  // hooks
  const { url, error, isLoading, retry } = useDocumentPreview(workspaceSlug, look);
  const [screenWidth] = useSize();
  const { t } = useTranslation();
  // derived values
  const canShowInPage = screenWidth >= WIDE_SCREEN && navigator.pdfViewerEnabled !== false;
  const sheet = cn("w-full overflow-hidden rounded-lg border border-subtle", SHEET_SHAPES[look.page_size]);
  const errorText = error?.message ?? t("client_portal.common.try_again");
  // On the first load the gray sheet or the button shows it
  const isUpdating = isLoading && Boolean(url) && canShowInPage;
  const loadingText = url ? t("documents.settings.preview_updating") : t("documents.settings.preview_loading");
  const failedText = error ? `${t("documents.settings.preview_failed")}. ${errorText}` : "";

  return (
    <section aria-label={t("documents.settings.preview")} className="flex flex-col gap-2">
      <div className="flex min-h-5 items-center justify-between gap-2">
        <h4 className="text-body-sm-medium text-primary">{t("documents.settings.preview")}</h4>
        {/* Screen readers hear every step, the page only shows what isn't clear from the sheet below */}
        <span role="status" className={isUpdating ? "text-caption-md-regular text-tertiary" : "sr-only"}>
          {isLoading ? loadingText : failedText}
        </span>
      </div>
      {error && !isLoading ? (
        <EmptyStateCompact
          assetKey="invalid-link"
          title={t("documents.settings.preview_failed")}
          description={errorText}
          actions={[{ label: t("client_portal.common.retry"), variant: "secondary", onClick: retry }]}
          rootClassName={cn(
            "rounded-lg border border-subtle px-4",
            canShowInPage ? SHEET_SHAPES[look.page_size] : "py-8"
          )}
        />
      ) : canShowInPage ? (
        url ? (
          <div className={cn(sheet, "relative")}>
            {/* A sandboxed frame can't show a PDF in Chrome. The file is ours, drawn by our own server. */}
            {/* oxlint-disable-next-line react/iframe-missing-sandbox */}
            <iframe
              // A new frame for each file: changing the address of one adds a step to the Back button
              key={url}
              src={`${url}#toolbar=0&navpanes=0&view=Fit`}
              title={t("documents.settings.preview")}
              // A little bigger than the sheet, which hides the dark edge a PDF viewer draws around a page
              className="absolute -inset-1.5 size-[calc(100%+0.75rem)] max-w-none"
            />
          </div>
        ) : (
          <Loader className={sheet}>
            <Loader.Item height="100%" width="100%" />
          </Loader>
        )
      ) : (
        <div>
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={isLoading ? t("documents.settings.preview_loading") : t("documents.settings.preview_open")}
            loading={isLoading}
            {...(url && !isLoading
              ? {
                  nativeButton: false,
                  render: (
                    <a href={url} target="_blank" rel="noreferrer" aria-label={t("documents.settings.preview_open")} />
                  ),
                }
              : {})}
          />
        </div>
      )}
    </section>
  );
}
