/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TIssue } from "@plane/types";
// local imports
import { CreateUpdateIssueModalBase } from "./base";
import type { IssuesModalProps } from "./modal";
import { IssueModalProvider } from "./provider";

type Props = IssuesModalProps & {
  dataForPreload: Partial<TIssue>;
};

export default function CreateUpdateIssueModalContent({ dataForPreload, ...props }: Props) {
  return (
    <IssueModalProvider
      templateId={props.templateId}
      dataForPreload={dataForPreload}
      allowedProjectIds={props.allowedProjectIds}
    >
      <CreateUpdateIssueModalBase {...props} />
    </IssueModalProvider>
  );
}
