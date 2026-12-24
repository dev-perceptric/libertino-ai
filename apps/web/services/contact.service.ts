/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TClientContactSwitch,
  TContact,
  TContactPayload,
  TContactQuery,
  TContacts,
  TPersonRemoval,
} from "@plane/types";
// services
import { AnswersService } from "@/services/answers.service";

/** The people the agency knows, at clients, at leads and at no company yet. */
export class ContactService extends AnswersService {
  constructor() {
    super(API_BASE_URL);
  }

  contacts(workspaceSlug: string, params: TContactQuery & { limit: number; offset: number }): Promise<TContacts> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/contacts/`, { params }));
  }

  contact(workspaceSlug: string, contactId: string): Promise<TContact> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/contacts/${contactId}/`));
  }

  /** Only saves them. Nobody gets an email. */
  add(workspaceSlug: string, data: TContactPayload): Promise<TContact> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/contacts/`, data));
  }

  update(
    workspaceSlug: string,
    contactId: string,
    data: Partial<TContactPayload & Record<TClientContactSwitch, boolean>>
  ): Promise<TContact> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/contacts/${contactId}/`, data));
  }

  remove(workspaceSlug: string, contactId: string): Promise<void> {
    return this.read(this.delete(`/api/workspaces/${workspaceSlug}/contacts/${contactId}/`));
  }

  /** Lets them into the portal, or sends the invitation again with a new link. */
  invite(workspaceSlug: string, contactId: string): Promise<TContact> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/contacts/${contactId}/invite/`));
  }

  /** Everything this workspace knows about a person, as a file. */
  exportData(workspaceSlug: string, contactId: string): Promise<Blob> {
    return this.read(
      this.get(`/api/workspaces/${workspaceSlug}/contacts/${contactId}/export/`, {}, { responseType: "blob" })
    );
  }

  whatGoes(workspaceSlug: string, contactId: string): Promise<TPersonRemoval> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/contacts/${contactId}/remove/`));
  }

  /** Forgets this person everywhere. It can't be taken back, so the address is typed again. */
  forget(workspaceSlug: string, contactId: string, email: string): Promise<void> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/contacts/${contactId}/remove/`, { email }));
  }
}
