/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId } from "react";
import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TBulkChangeInput, TBulkPreview } from "@plane/types";
// hooks
import { useBulkChange } from "@/hooks/use-bulk-change";
// local imports
import type { TBulkError } from "./dialog";

type TPreviewState = {
  preview: TBulkPreview | undefined;
  error: TBulkError | undefined;
  isLoading: boolean;
  retry: () => void;
};

/** What a change would do. Without an input there's nothing to ask yet. */
export const useBulkPreview = (
  workspaceSlug: string,
  issueIds: string[],
  input: TBulkChangeInput | undefined
): TPreviewState => {
  // Every dialog asks for itself, so nobody sees what was true a minute ago
  const id = useId();
  // hooks
  const { preview } = useBulkChange(workspaceSlug);
  const { data, error, isLoading, isValidating, mutate } = useSWR<TBulkPreview, TBulkError>(
    input ? `BULK_PREVIEW_${id}_${JSON.stringify(input)}` : null,
    () => preview(issueIds, input as TBulkChangeInput),
    { revalidateOnFocus: false, revalidateIfStale: false, shouldRetryOnError: false }
  );

  return {
    preview: data,
    error: isValidating ? undefined : error,
    isLoading: isLoading || (isValidating && !data),
    retry: () => void mutate(),
  };
};

export function PreviewLoader() {
  return (
    <Loader className="flex flex-col gap-2">
      <Loader.Item height="20px" width="100%" />
      <Loader.Item height="20px" width="100%" />
      <Loader.Item height="20px" width="70%" />
    </Loader>
  );
}

export function PreviewError(props: { title: string; error: TBulkError; onRetry: () => void }) {
  const { title, error, onRetry } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <div role="alert" className="flex flex-col items-start gap-2">
      <p className="text-body-xs-regular text-danger-primary">
        {title}. {error.error ?? t("bulk_changes.common.check_connection")}
      </p>
      <Button variant="secondary" size="md" stretch="auto" label={t("bulk_changes.common.retry")} onClick={onRetry} />
    </div>
  );
}
