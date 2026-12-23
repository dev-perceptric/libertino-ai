/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TBookingChange,
  TBookingScope,
  TBookingsChange,
  TMyPlan,
  TNewBookingPayload,
  TPickedBooking,
  TPlaceholder,
  TPlaceholderPayload,
  TPlan,
  TPlanAnswer,
  TPlanSettings,
  TPlanSpan,
  TPlanView,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** Every change of bookings takes the days on screen, so the hours in the answer fit them. */
export class PlanningService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async plan(workspaceSlug: string, { first, days }: TPlanSpan): Promise<TPlan> {
    return this.get(`/api/workspaces/${workspaceSlug}/plan/`, { params: { first, days } })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async myPlan(workspaceSlug: string, first: string): Promise<TMyPlan> {
    return this.get(`/api/workspaces/${workspaceSlug}/my-plan/`, { params: { first } })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async book(workspaceSlug: string, span: TPlanSpan, data: TNewBookingPayload): Promise<TPlanAnswer> {
    return this.post(`/api/workspaces/${workspaceSlug}/bookings/`, data, { params: toParams(span) })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async changeBooking(
    workspaceSlug: string,
    span: TPlanSpan,
    booking: TPickedBooking,
    scope: TBookingScope,
    data: TBookingChange
  ): Promise<TPlanAnswer> {
    return this.patch(
      `/api/workspaces/${workspaceSlug}/bookings/${booking.id}/`,
      { ...data, version: booking.version, scope },
      { params: toParams(span) }
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async deleteBooking(
    workspaceSlug: string,
    span: TPlanSpan,
    booking: TPickedBooking,
    scope: TBookingScope
  ): Promise<TPlanAnswer> {
    return this.delete(`/api/workspaces/${workspaceSlug}/bookings/${booking.id}/`, undefined, {
      params: { ...toParams(span), version: booking.version, scope },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** Moves, hands over, deletes, splits or copies bookings, all of them or none. */
  async changeBookings(workspaceSlug: string, span: TPlanSpan, data: TBookingsChange): Promise<TPlanAnswer> {
    return this.post(`/api/workspaces/${workspaceSlug}/bookings/change/`, data, { params: toParams(span) })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async undo(workspaceSlug: string, span: TPlanSpan, change_id: string): Promise<TPlanAnswer> {
    return this.post(`/api/workspaces/${workspaceSlug}/plan/undo/`, { change_id }, { params: toParams(span) })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async updateSettings(workspaceSlug: string, data: Partial<TPlanSettings>): Promise<TPlanSettings> {
    return this.patch(`/api/workspaces/${workspaceSlug}/plan/settings/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async views(workspaceSlug: string): Promise<TPlanView[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/plan/views/`)
      .then((response) => response?.data?.views)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async addView(workspaceSlug: string, data: Omit<TPlanView, "id">): Promise<TPlanView[]> {
    return this.post(`/api/workspaces/${workspaceSlug}/plan/views/`, data)
      .then((response) => response?.data?.views)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async updateView(workspaceSlug: string, viewId: string, data: Partial<Omit<TPlanView, "id">>): Promise<TPlanView[]> {
    return this.patch(`/api/workspaces/${workspaceSlug}/plan/views/${viewId}/`, data)
      .then((response) => response?.data?.views)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async deleteView(workspaceSlug: string, viewId: string): Promise<TPlanView[]> {
    return this.delete(`/api/workspaces/${workspaceSlug}/plan/views/${viewId}/`)
      .then((response) => response?.data?.views)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async addPlaceholder(workspaceSlug: string, data: TPlaceholderPayload): Promise<TPlaceholder> {
    return this.post(`/api/workspaces/${workspaceSlug}/placeholders/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async updatePlaceholder(
    workspaceSlug: string,
    placeholderId: string,
    data: Partial<TPlaceholderPayload>
  ): Promise<TPlaceholder> {
    return this.patch(`/api/workspaces/${workspaceSlug}/placeholders/${placeholderId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** With bookings it answers how many there are, until you say that they can go too. */
  async deletePlaceholder(workspaceSlug: string, placeholderId: string, withBookings: boolean): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/placeholders/${placeholderId}/`, undefined, {
      params: withBookings ? { with_bookings: true } : {},
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }
}

const toParams = ({ first, days }: TPlanSpan) => ({ first, days });
