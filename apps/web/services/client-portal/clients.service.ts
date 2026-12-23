/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TClientCompany,
  TClientCompanyPayload,
  TClientContactSwitch,
  TClientDetailsPayload,
  TClientItems,
  TClientSummary,
  TClientWorkItem,
  TNewClientPayload,
  TPortalFileRow,
  TPortalLook,
  TPortalSummary,
  TRequestType,
  TReviewPayload,
  TWorkItemClient,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** The team's side of the client portal. */
export class ClientsService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async clients(workspaceSlug: string): Promise<TClientCompany[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/clients/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** Makes the client with their project, and sends the invitation. */
  async createClient(workspaceSlug: string, data: TNewClientPayload): Promise<TClientCompany> {
    return this.post(`/api/workspaces/${workspaceSlug}/clients/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** A client to be, without a project or an invitation. */
  async createLead(workspaceSlug: string, name: string): Promise<TClientCompany> {
    return this.post(`/api/workspaces/${workspaceSlug}/clients/leads/`, { name })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** The numbers on top of a client's page. */
  async clientSummary(workspaceSlug: string, companyId: string): Promise<TClientSummary> {
    return this.get(`/api/workspaces/${workspaceSlug}/clients/${companyId}/summary/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateClient(
    workspaceSlug: string,
    companyId: string,
    data: Partial<TClientCompanyPayload & TClientDetailsPayload>
  ): Promise<TClientCompany> {
    return this.patch(`/api/workspaces/${workspaceSlug}/clients/${companyId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteClient(workspaceSlug: string, companyId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/clients/${companyId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async archiveClient(workspaceSlug: string, companyId: string): Promise<TClientCompany> {
    return this.post(`/api/workspaces/${workspaceSlug}/clients/${companyId}/archive/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async bringBackClient(workspaceSlug: string, companyId: string): Promise<TClientCompany> {
    return this.delete(`/api/workspaces/${workspaceSlug}/clients/${companyId}/archive/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async clientFiles(workspaceSlug: string, companyId: string): Promise<TPortalFileRow[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/clients/${companyId}/files/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async clientItems(workspaceSlug: string, companyId: string): Promise<TClientItems> {
    return this.get(`/api/workspaces/${workspaceSlug}/clients/${companyId}/items/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** Only saves the person when `invite` is off. They get no email and no portal. */
  async addContact(
    workspaceSlug: string,
    companyId: string,
    data: { name: string; email: string; invite: boolean }
  ): Promise<TClientCompany> {
    return this.post(`/api/workspaces/${workspaceSlug}/clients/${companyId}/contacts/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** Invites someone who's only saved, or sends a new link that replaces the old one. */
  async inviteContact(workspaceSlug: string, companyId: string, contactId: string): Promise<TClientCompany> {
    return this.post(`/api/workspaces/${workspaceSlug}/clients/${companyId}/contacts/${contactId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateContact(
    workspaceSlug: string,
    companyId: string,
    contactId: string,
    data: Partial<Record<TClientContactSwitch, boolean>>
  ): Promise<TClientCompany> {
    return this.patch(`/api/workspaces/${workspaceSlug}/clients/${companyId}/contacts/${contactId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async removeContact(workspaceSlug: string, companyId: string, contactId: string): Promise<TClientCompany> {
    return this.delete(`/api/workspaces/${workspaceSlug}/clients/${companyId}/contacts/${contactId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async requestTypes(workspaceSlug: string): Promise<TRequestType[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/request-types/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async saveRequestType(
    workspaceSlug: string,
    data: Omit<TRequestType, "id">,
    requestTypeId?: string
  ): Promise<TRequestType> {
    const request = requestTypeId
      ? this.patch(`/api/workspaces/${workspaceSlug}/request-types/${requestTypeId}/`, data)
      : this.post(`/api/workspaces/${workspaceSlug}/request-types/`, data);
    return request
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteRequestType(workspaceSlug: string, requestTypeId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/request-types/${requestTypeId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async portalSettings(workspaceSlug: string): Promise<TPortalSummary> {
    return this.get(`/api/workspaces/${workspaceSlug}/portal-settings/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updatePortalSettings(workspaceSlug: string, data: TPortalLook): Promise<TPortalSummary> {
    return this.patch(`/api/workspaces/${workspaceSlug}/portal-settings/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** The shared work items of a project, so Intake can name the client behind each one. */
  async projectItems(workspaceSlug: string, projectId: string): Promise<TClientWorkItem[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/client-items/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async workItem(workspaceSlug: string, projectId: string, issueId: string): Promise<TWorkItemClient> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/client/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateWorkItem(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    data: { is_shared: boolean; company_id?: string } | { decline_reason: string }
  ): Promise<TWorkItemClient> {
    return this.patch(`/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/client/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async sendForReview(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    data: TReviewPayload
  ): Promise<TWorkItemClient> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/client/reviews/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async takeBackReview(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    roundId: string
  ): Promise<TWorkItemClient> {
    return this.delete(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/client/reviews/${roundId}/`
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** Email the client about a version they haven't answered. */
  async remindReview(workspaceSlug: string, projectId: string, issueId: string, roundId: string): Promise<void> {
    return this.post(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/client/reviews/${roundId}/remind/`
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
