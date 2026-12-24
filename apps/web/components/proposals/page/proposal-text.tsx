/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { RichTextEditorWithRef } from "@plane/editor";
import type { TFileHandler, TMentionHandler } from "@plane/editor";

const NO_FILE = async () => "";
const NOTHING = async () => undefined;

/** Proposals have no pictures, and whoever reads one can be in no workspace at all. So nothing is looked up. */
const FILES: TFileHandler = {
  assetsUploadStatus: {},
  cancel: () => undefined,
  checkIfAssetExists: async () => false,
  delete: NOTHING,
  duplicate: NO_FILE,
  getAssetDownloadSrc: NO_FILE,
  getAssetSrc: NO_FILE,
  restore: NOTHING,
  upload: NO_FILE,
  validation: { maxFileSize: 0 },
};

/** The server wrote people's names as text. */
const MENTIONS: TMentionHandler = { renderComponent: () => null };

const DISPLAY = { fontSize: "large-font", fontStyle: "sans-serif" } as const;

/** A text of a proposal, to read. The server took out what a client shouldn't get. */
export function ProposalText({ id, html }: { id: string; html: string }) {
  return (
    <RichTextEditorWithRef
      // It only reads its text once
      key={html}
      editable={false}
      id={id}
      initialValue={html}
      displayConfig={DISPLAY}
      containerClassName="border-none p-0!"
      disabledExtensions={["ai", "image", "issue-embed"]}
      flaggedExtensions={[]}
      extendedEditorProps={{}}
      fileHandler={FILES}
      mentionHandler={MENTIONS}
      getEditorMetaData={() => ({ file_assets: [], user_mentions: [] })}
    />
  );
}
