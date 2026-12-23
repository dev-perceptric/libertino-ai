/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TApprovalCount,
  TApprovalDecided,
  TApprovalDecision,
  TApprovalMember,
  TApprovalPage,
  TApprovalScope,
  TApprovalSettings,
  TStandIn,
  TStandInPayload,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

export class ApprovalsService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async list(workspaceSlug: string, scope: TApprovalScope, limit: number, offset: number): Promise<TApprovalPage> {
    return this.get(`/api/workspaces/${workspaceSlug}/approvals/`, { params: { scope, limit, offset } })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async count(workspaceSlug: string): Promise<TApprovalCount> {
    return this.get(`/api/workspaces/${workspaceSlug}/approvals/count/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** Resolves when at least one was decided. When none was, it throws the same answer with an `error`. */
  async decide(
    workspaceSlug: string,
    ids: string[],
    state: TApprovalDecision,
    note = "",
    /** What the reader saw, by request. One that changed since isn't decided. */
    versions: Record<string, string> = {}
  ): Promise<TApprovalDecided> {
    return this.post(`/api/workspaces/${workspaceSlug}/approvals/decide/`, { ids, state, note, versions })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async settings(workspaceSlug: string): Promise<TApprovalSettings> {
    return this.get(`/api/workspaces/${workspaceSlug}/approval-settings/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async switchKind(workspaceSlug: string, kind: string, is_on: boolean): Promise<TApprovalSettings> {
    return this.patch(`/api/workspaces/${workspaceSlug}/approval-settings/`, { kind, is_on })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** `memberId` is the workspace member, `manager_id` a user. */
  async setManager(workspaceSlug: string, memberId: string, manager_id: string | null): Promise<TApprovalMember> {
    return this.patch(`/api/workspaces/${workspaceSlug}/members/${memberId}/manager/`, { manager_id })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** Your own. */
  async standIn(workspaceSlug: string): Promise<TStandIn | null> {
    return this.get(`/api/workspaces/${workspaceSlug}/approval-stand-in/`)
      .then((response) => response?.data?.stand_in)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** Your own, or for admins the one of `person_id`. */
  async saveStandIn(workspaceSlug: string, data: TStandInPayload & { person_id?: string }): Promise<TStandIn> {
    return this.put(`/api/workspaces/${workspaceSlug}/approval-stand-in/`, data)
      .then((response) => response?.data?.stand_in)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async removeStandIn(workspaceSlug: string, person_id?: string): Promise<void> {
    return this.delete(
      `/api/workspaces/${workspaceSlug}/approval-stand-in/${person_id ? `?person_id=${person_id}` : ""}`
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }
}
