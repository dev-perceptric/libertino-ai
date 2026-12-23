/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import { generateFileUploadPayload, getFileMetaDataForUpload } from "@plane/services";
import type { TFileSignedURLResponse, TTeamNoteFile, TTeamNotePayload, TTimeline, TTimelineNote } from "@plane/types";
// services
import { AnswersService } from "@/services/answers.service";
import { FileUploadService } from "@/services/file-upload.service";

/** What notes and timelines are about. */
export type TNoteSubject = { type: "deals" | "clients"; id: string };

/** The team's own notes about deals and clients, which a client never sees. */
export class TeamNoteService extends AnswersService {
  constructor() {
    super(API_BASE_URL);
  }

  timeline(
    workspaceSlug: string,
    { type, id }: TNoteSubject,
    params: { limit: number; offset: number; kind?: "note" }
  ): Promise<TTimeline> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/${type}/${id}/timeline/`, { params }));
  }

  /** Throws a `TCantSee` when it mentions someone who can't open the deal. */
  add(workspaceSlug: string, { type, id }: TNoteSubject, data: TTeamNotePayload): Promise<TTimelineNote> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/${type}/${id}/notes/`, data));
  }

  update(workspaceSlug: string, noteId: string, data: TTeamNotePayload): Promise<TTimelineNote> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/team-notes/${noteId}/`, data));
  }

  remove(workspaceSlug: string, noteId: string): Promise<void> {
    return this.read(this.delete(`/api/workspaces/${workspaceSlug}/team-notes/${noteId}/`));
  }

  /** The file is only for whoever uploads it, until it's under a note. */
  async upload(workspaceSlug: string, file: File): Promise<TTeamNoteFile> {
    const url = `/api/workspaces/${workspaceSlug}/team-note-files/`;
    const answer = await this.read<TFileSignedURLResponse>(this.post(url, await getFileMetaDataForUpload(file)));
    await new FileUploadService().uploadFile(answer.upload_data.url, generateFileUploadPayload(answer, file));
    return this.read(this.patch(`${url}${answer.asset_id}/`));
  }

  /** Opens the file, for people who can read its note. */
  getFileUrl(workspaceSlug: string, fileId: string): string {
    return `${this.baseURL}/api/workspaces/${workspaceSlug}/team-note-files/${fileId}/`;
  }
}
