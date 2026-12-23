/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import { generateFileUploadPayload, getFileMetaDataForUpload } from "@plane/services";
import type {
  TFileSignedURLResponse,
  TTimeOffAwayList,
  TTimeOffCorrection,
  TTimeOffFilters,
  TTimeOffKind,
  TTimeOffKindPayload,
  TTimeOffKindSettings,
  TTimeOffPage,
  TTimeOffPayload,
  TTimeOffPersonSums,
  TTimeOffPreview,
  TTimeOffPreviewParams,
  TTimeOffRequest,
  TTimeOffRequestDetail,
  TTimeOffSettings,
  TTimeOffSums,
  TTimeOffTeamSums,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";
import { FileUploadService } from "@/services/file-upload.service";

/** The answer, or the server's own `{ error }` when it says no. */
const read = async <TAnswer>(request: Promise<{ data: TAnswer }>): Promise<TAnswer> => {
  try {
    const response = await request;
    return response.data;
  } catch (error) {
    throw (error as { response?: { data?: unknown } })?.response?.data ?? error;
  }
};

export class TimeOffService extends APIService {
  private fileUploadService = new FileUploadService();

  constructor() {
    super(API_BASE_URL);
  }

  private url(workspaceSlug: string, path: string): string {
    return `/api/workspaces/${workspaceSlug}/time-off/${path}/`;
  }

  async kinds(workspaceSlug: string): Promise<TTimeOffKind[]> {
    const { kinds } = await read<{ kinds: TTimeOffKind[] }>(this.get(this.url(workspaceSlug, "kinds")));
    return kinds;
  }

  /** With the rules and the archived ones, for admins. */
  async allKinds(workspaceSlug: string): Promise<TTimeOffKindSettings[]> {
    const { kinds } = await read<{ kinds: TTimeOffKindSettings[] }>(
      this.get(this.url(workspaceSlug, "kinds"), { params: { all: 1 } })
    );
    return kinds;
  }

  async addKind(workspaceSlug: string, data: TTimeOffKindPayload): Promise<TTimeOffKindSettings> {
    return read(this.post(this.url(workspaceSlug, "kinds"), data));
  }

  async updateKind(workspaceSlug: string, id: string, data: TTimeOffKindPayload): Promise<TTimeOffKindSettings> {
    return read(this.patch(this.url(workspaceSlug, `kinds/${id}`), data));
  }

  async removeKind(workspaceSlug: string, id: string): Promise<void> {
    return read(this.delete(this.url(workspaceSlug, `kinds/${id}`)));
  }

  async sums(workspaceSlug: string): Promise<TTimeOffSums> {
    return read(this.get(this.url(workspaceSlug, "allowances")));
  }

  async teamSums(workspaceSlug: string, limit: number, offset: number): Promise<TTimeOffTeamSums> {
    return read(this.get(this.url(workspaceSlug, "allowances"), { params: { scope: "team", limit, offset } }));
  }

  async correct(workspaceSlug: string, data: TTimeOffCorrection): Promise<TTimeOffPersonSums> {
    return read(this.patch(this.url(workspaceSlug, "allowances"), data));
  }

  /** What someone gets this year when they start on that day, of their own number or else of everyone's. */
  async share(workspaceSlug: string, kind_id: string, starts_on: string, per_year?: number): Promise<number> {
    const { amount } = await read<{ amount: number }>(
      this.get(this.url(workspaceSlug, "allowances/share"), { params: { kind_id, starts_on, per_year } })
    );
    return amount;
  }

  async settings(workspaceSlug: string): Promise<TTimeOffSettings> {
    return read(this.get(this.url(workspaceSlug, "settings")));
  }

  async updateSettings(
    workspaceSlug: string,
    data: Partial<Pick<TTimeOffSettings, "year_starts" | "is_set_up">>
  ): Promise<TTimeOffSettings> {
    return read(this.patch(this.url(workspaceSlug, "settings"), data));
  }

  async requests(
    workspaceSlug: string,
    filters: TTimeOffFilters,
    limit: number,
    offset: number
  ): Promise<TTimeOffPage> {
    return read(this.get(this.url(workspaceSlug, "requests"), { params: { ...filters, limit, offset } }));
  }

  async getRequest(workspaceSlug: string, id: string): Promise<TTimeOffRequestDetail> {
    return read(this.get(this.url(workspaceSlug, `requests/${id}`)));
  }

  /** What these days would take, before they're sent. */
  async preview(workspaceSlug: string, params: TTimeOffPreviewParams): Promise<TTimeOffPreview> {
    return read(this.get(this.url(workspaceSlug, "requests/preview"), { params }));
  }

  async ask(workspaceSlug: string, data: TTimeOffPayload): Promise<TTimeOffRequest> {
    return read(this.post(this.url(workspaceSlug, "requests"), data));
  }

  /** While it waits. After "sent back" this sends it again. */
  async change(
    workspaceSlug: string,
    id: string,
    data: Partial<Omit<TTimeOffPayload, "person_id">>
  ): Promise<TTimeOffRequest> {
    return read(this.patch(this.url(workspaceSlug, `requests/${id}`), data));
  }

  async withdraw(workspaceSlug: string, id: string): Promise<TTimeOffRequest> {
    return read(this.post(this.url(workspaceSlug, `requests/${id}/withdraw`)));
  }

  /** Days until today stay taken. With `all`, for admins, those come back too. */
  async cancel(workspaceSlug: string, id: string, all = false): Promise<TTimeOffRequest> {
    return read(this.post(this.url(workspaceSlug, `requests/${id}/cancel`), all ? { all } : {}));
  }

  /** The address of the file. It works for the person, their manager and admins. */
  getFileUrl(workspaceSlug: string, id: string): string {
    return `${this.baseURL}${this.url(workspaceSlug, `requests/${id}/file`)}`;
  }

  async uploadFile(workspaceSlug: string, id: string, file: File): Promise<TTimeOffRequest> {
    const url = this.url(workspaceSlug, `requests/${id}/file`);
    const signed = await read<TFileSignedURLResponse>(this.post(url, await getFileMetaDataForUpload(file)));
    await this.fileUploadService.uploadFile(signed.upload_data.url, generateFileUploadPayload(signed, file));
    return read(this.patch(url, { asset_id: signed.asset_id }));
  }

  async removeFile(workspaceSlug: string, id: string): Promise<void> {
    return read(this.delete(this.url(workspaceSlug, `requests/${id}/file`)));
  }

  /** Without days: today and the 13 days after. */
  async away(workspaceSlug: string, first?: string, last?: string): Promise<TTimeOffAwayList> {
    return read(this.get(this.url(workspaceSlug, "away"), { params: { first, last } }));
  }

  /** Your own open sick day, if there is one. */
  async sick(workspaceSlug: string): Promise<TTimeOffRequest | null> {
    const { request } = await read<{ request: TTimeOffRequest | null }>(this.get(this.url(workspaceSlug, "sick")));
    return request;
  }

  async startSick(workspaceSlug: string): Promise<TTimeOffRequest> {
    return read(this.post(this.url(workspaceSlug, "sick")));
  }

  /** A last day before the first one means it was a mistake. */
  async endSick(workspaceSlug: string, last_day: string, last_is_half = false): Promise<TTimeOffRequest> {
    return read(this.patch(this.url(workspaceSlug, "sick"), { last_day, last_is_half }));
  }
}
