/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { DocumentEditorWithRef } from "@plane/editor";
import type { TFileHandler, TMentionHandler } from "@plane/editor";
// local imports
import { usePortal } from "./context";

const DISPLAY = { fontSize: "large-font", fontStyle: "sans-serif", wideLayout: true } as const;

/** The server wrote people's names as text, so there's nothing to look up. */
const MENTIONS: TMentionHandler = { renderComponent: () => null };

const NO_FILE = async () => "";
const NOTHING = async () => undefined;

type Props = {
  documentId: string;
  html: string;
};

/** The text of a shared page, drawn like the team sees it. Asks nothing of a workspace: a client is in none. */
export function PortalDocumentBody(props: Props) {
  const { documentId, html } = props;
  // hooks
  const { slug, getFileUrl } = usePortal();
  // derived values
  const fileHandler = useMemo<TFileHandler>(() => {
    // Pictures come through the document, which checks access for each of them
    const getSrc = async (assetId: string) =>
      assetId.startsWith("http")
        ? assetId
        : getFileUrl(`/api/portal/${slug}/documents/${documentId}/files/${assetId}/`);
    return {
      assetsUploadStatus: {},
      cancel: () => undefined,
      checkIfAssetExists: async () => true,
      delete: NOTHING,
      duplicate: NO_FILE,
      getAssetDownloadSrc: getSrc,
      getAssetSrc: getSrc,
      restore: NOTHING,
      upload: NO_FILE,
      validation: { maxFileSize: 0 },
    };
  }, [slug, documentId, getFileUrl]);

  return (
    <DocumentEditorWithRef
      editable={false}
      id={documentId}
      value={html}
      displayConfig={DISPLAY}
      containerClassName="p-0 border-none"
      disabledExtensions={["ai", "collaboration-cursor"]}
      flaggedExtensions={[]}
      extendedEditorProps={{}}
      fileHandler={fileHandler}
      mentionHandler={MENTIONS}
      getEditorMetaData={() => ({ file_assets: [], user_mentions: [] })}
    />
  );
}
