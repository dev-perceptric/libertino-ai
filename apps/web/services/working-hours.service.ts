/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  THoliday,
  THolidayCalendar,
  THolidayCalendarPayload,
  THolidayCalendars,
  THolidayCountries,
  THoursChange,
  THoursPayload,
  TWorkingHours,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

export class WorkingHoursService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async list(workspaceSlug: string): Promise<TWorkingHours> {
    return this.get(`/api/workspaces/${workspaceSlug}/working-hours/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** An admin's count at once. Anyone else's are a suggestion, and replace their open one. */
  async save(workspaceSlug: string, data: THoursPayload): Promise<THoursChange> {
    return this.post(`/api/workspaces/${workspaceSlug}/working-hours/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async confirm(workspaceSlug: string, id: string): Promise<THoursChange> {
    return this.post(`/api/workspaces/${workspaceSlug}/working-hours/${id}/confirm/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** Declines or takes back a suggestion, or drops hours that haven't started. */
  async remove(workspaceSlug: string, id: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/working-hours/${id}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async calendars(workspaceSlug: string): Promise<THolidayCalendars> {
    return this.get(`/api/workspaces/${workspaceSlug}/holiday-calendars/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async countries(workspaceSlug: string, country?: string): Promise<THolidayCountries> {
    return this.get(`/api/workspaces/${workspaceSlug}/holiday-calendars/countries/`, { params: { country } })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async addCalendar(workspaceSlug: string, data: THolidayCalendarPayload): Promise<THolidayCalendar> {
    return this.post(`/api/workspaces/${workspaceSlug}/holiday-calendars/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async updateCalendar(
    workspaceSlug: string,
    id: string,
    data: Partial<THolidayCalendarPayload & Pick<THolidayCalendar, "is_default">>
  ): Promise<THolidayCalendar> {
    return this.patch(`/api/workspaces/${workspaceSlug}/holiday-calendars/${id}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async deleteCalendar(workspaceSlug: string, id: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/holiday-calendars/${id}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async addDay(
    workspaceSlug: string,
    calendarId: string,
    data: Pick<THoliday, "date" | "name" | "is_half_day">
  ): Promise<THoliday> {
    return this.post(`/api/workspaces/${workspaceSlug}/holiday-calendars/${calendarId}/days/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async updateDay(
    workspaceSlug: string,
    calendarId: string,
    dayId: string,
    data: Partial<Pick<THoliday, "name" | "is_half_day" | "is_removed">>
  ): Promise<THoliday> {
    return this.patch(`/api/workspaces/${workspaceSlug}/holiday-calendars/${calendarId}/days/${dayId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** A day of the country can be brought back. One that someone added is gone. */
  async removeDay(workspaceSlug: string, calendarId: string, dayId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/holiday-calendars/${calendarId}/days/${dayId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }
}
