/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TReportEvery, TReportFormat, TReportSchedule, TReportSchedulePayload } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { looksLikeEmail } from "@/components/client-portal/team/helper";
import { useDates } from "@/components/project-overview/helper";
import { getIntlLocale, showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUser } from "@/hooks/store/user";
import { useMoneyAccess } from "@/hooks/use-money-access";
import { useReloadReports, useReport, useReportSchedule } from "@/hooks/use-reports";
// services
import type { TReportError } from "@/services/reports.service";
import { ReportsService } from "@/services/reports.service";
// local imports
import { FORMATS } from "./download-menu";
import { hasAmounts, useWeekday } from "./helper";
import { getNextTime } from "./next-time";
import { OutsideWarning } from "./outside-warning";
import { PeopleField } from "./people-field";

const reportsService = new ReportsService();

const RHYTHMS: TReportEvery[] = ["day", "week", "month"];
const DAYS_IN_WEEK = 7;
const MOST_DAYS_IN_MONTH = 31;
const DAYS_IN_EVERY_MONTH = 28;
const HALF_HOURS = Array.from(
  { length: 48 },
  (_, index) => `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`
);
const DEFAULTS = { every: "week", weekday: 0, day: 1, time: "09:00", format: "xlsx", skips_empty: true } as const;

type Props = {
  workspaceSlug: string;
  report: { id: string; name: string };
  title?: string;
  /** Changes on the screen that aren't in what's sent */
  hasChanges?: boolean;
  onClose: () => void;
  onSaved: () => void;
};

type TErrors = Partial<Record<"people" | "emails", string>>;

const ScheduleForm = observer(function ScheduleForm(props: Props & { schedule: TReportSchedule | null }) {
  const { workspaceSlug, report, title, hasChanges = false, schedule, onClose, onSaved } = props;
  // hooks
  const { t, currentLocale } = useTranslation();
  const { data: user } = useUser();
  const { currentWorkspace } = useWorkspace();
  const { data: saved, mutate: reloadReport } = useReport(workspaceSlug, report.id);
  const { mutate: setSchedule } = useReportSchedule(workspaceSlug, report.id);
  const getWeekday = useWeekday();
  const { formatAgo } = useDates();
  const reloadReports = useReloadReports();
  // states
  const [form, setForm] = useState({
    every: schedule?.every ?? DEFAULTS.every,
    weekday: schedule?.weekday ?? DEFAULTS.weekday,
    day: schedule?.day ?? DEFAULTS.day,
    time: schedule?.time ?? DEFAULTS.time,
    people: schedule?.people ?? (user ? [user.id] : []),
    format: schedule?.format ?? DEFAULTS.format,
    skips_empty: schedule?.skips_empty ?? DEFAULTS.skips_empty,
  });
  const [emails, setEmails] = useState(schedule?.emails.join(", ") ?? "");
  const [isPaused, setIsPaused] = useState(schedule?.state === "off");
  const [errors, setErrors] = useState<TErrors>({});
  const [busy, setBusy] = useState<"save" | "test" | "stop" | undefined>();
  const [outside, setOutside] = useState<string[] | undefined>();
  const [isStopping, setIsStopping] = useState(false);
  // derived values
  // Only someone who sees every amount sends numbers outside the team
  const { seesAll } = useMoneyAccess(workspaceSlug);
  const timeZone = schedule?.timezone ?? currentWorkspace?.timezone ?? "UTC";
  const locale = getIntlLocale(currentLocale);
  const next = getNextTime(form, timeZone);
  const times = HALF_HOURS.includes(form.time) ? HALF_HOURS : [form.time, ...HALF_HOURS];

  const change = (values: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...values }));
    setErrors({});
  };

  // Both are written as UTC, so no other clock comes in between
  const clock = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: "UTC" });
  const formatTime = (time: string) => clock.format(new Date(`2024-01-01T${time}Z`));
  const formatMoment = (moment: Date) =>
    new Intl.DateTimeFormat(locale, {
      weekday: "long",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(moment);

  const showError = (key: string, error: unknown) => showTimeError(t(key), error, t("client_portal.common.try_again"));

  const save = async (confirmsOutside: boolean) => {
    const addresses = emails.split(",").flatMap((email) => email.trim() || []);
    const wrong = addresses.find((email) => !looksLikeEmail(email));
    if (wrong) {
      setErrors({ emails: t("reports.send.emails_wrong", { email: wrong }) });
      return;
    }
    if (form.people.length + addresses.length === 0) {
      setErrors({ people: t("reports.send.people_required") });
      return;
    }
    const data: TReportSchedulePayload = {
      ...form,
      emails: addresses,
      state: isPaused ? "off" : "on",
      ...(confirmsOutside ? { confirms_outside: true, version: saved?.version } : {}),
    };
    setBusy("save");
    try {
      const result = await reportsService.saveSchedule(workspaceSlug, report.id, data);
      void setSchedule(result, { revalidate: false });
      void reloadReport();
      void reloadReports();
      setToast({
        type: "success",
        title: t(isPaused ? "reports.send.saved_paused" : "reports.send.saved"),
        message: result.needs_confirming ? t("reports.send.admin_confirms") : undefined,
      });
      onSaved();
      onClose();
    } catch (error) {
      const { code, field, emails: outsiders, error: reason } = (error ?? {}) as TReportError;
      setOutside(code === "outside" ? outsiders : undefined);
      if (code === "outside") return;
      // Someone agrees to the numbers they've seen, so the changed ones have to show first
      if (code === "changed") void reloadReport();
      if (field === "people" || (field === "emails" && seesAll)) setErrors({ [field]: reason });
      else showError("reports.send.failed", error);
    } finally {
      setBusy(undefined);
    }
  };

  const handleTest = async () => {
    setBusy("test");
    try {
      const { email } = await reportsService.sendTest(workspaceSlug, report.id, form.format);
      setToast({
        type: "success",
        title: t("reports.send.test_sent", { email }),
        message: t("reports.send.test_sent_description"),
      });
    } catch (error) {
      showError("reports.send.test_failed", error);
    } finally {
      setBusy(undefined);
    }
  };

  const handleStop = async () => {
    setBusy("stop");
    try {
      await reportsService.stopSending(workspaceSlug, report.id);
      void setSchedule(null, { revalidate: false });
      void reloadReport();
      void reloadReports();
      setToast({ type: "success", title: t("reports.send.stop_done") });
      onSaved();
      onClose();
    } catch (error) {
      setIsStopping(false);
      showError("reports.send.stop_failed", error);
      setBusy(undefined);
    }
  };

  const getStatus = () => {
    if (schedule?.state === "stopped") return t("reports.send.stopped", { person: schedule.owner_name });
    if (isPaused) return t("reports.send.paused");
    return next ? t("reports.send.next", { date: formatMoment(next) }) : "";
  };

  const getSubmitLabel = () => {
    if (!schedule || schedule.state === "stopped") return "reports.send.submit";
    return schedule.needs_confirming && seesAll ? "reports.send.confirm" : "reports.send.update";
  };

  return (
    <>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void save(false);
        }}
        noValidate
        className="flex min-h-0 flex-1 flex-col"
      >
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{title ?? t("reports.send.title")}</DialogTitle>
            </DialogHeading>
          </DialogHeader>
          <DialogBody tabIndex={0}>
            <div className="flex flex-col gap-5">
              {schedule?.needs_confirming && (
                <p className="text-body-sm-regular text-secondary">
                  {t(seesAll ? "reports.send.needs_confirming" : "reports.send.admin_confirms")}
                </p>
              )}
              {/* On its own a select is wider than half of this */}
              <div className="grid grid-cols-1 gap-x-3 gap-y-5 sm:grid-cols-2 [&_button]:min-w-0">
                <SelectField
                  size="lg"
                  label={t("reports.send.every")}
                  options={RHYTHMS.map((value) => ({ value, label: t(`reports.send.every_${value}`) }))}
                  value={form.every}
                  onValueChange={(value) => value && change({ every: value as TReportEvery })}
                />
                {form.every === "week" && (
                  <SelectField
                    size="lg"
                    label={t("reports.send.day")}
                    options={Array.from({ length: DAYS_IN_WEEK }, (_, weekday) => ({
                      value: String(weekday),
                      label: getWeekday(weekday),
                    }))}
                    value={String(form.weekday)}
                    onValueChange={(value) => value && change({ weekday: Number(value) })}
                  />
                )}
                {form.every === "month" && (
                  <SelectField
                    size="lg"
                    label={t("reports.send.day_of_month")}
                    options={Array.from({ length: MOST_DAYS_IN_MONTH }, (_, index) => ({
                      value: String(index + 1),
                      label: String(index + 1),
                    }))}
                    value={String(form.day)}
                    hint={form.day > DAYS_IN_EVERY_MONTH ? t("reports.send.last_day_hint") : undefined}
                    onValueChange={(value) => value && change({ day: Number(value) })}
                  />
                )}
                <SelectField
                  size="lg"
                  label={t("reports.send.time")}
                  options={times.map((value) => ({ value, label: formatTime(value) }))}
                  value={form.time}
                  hint={t("reports.send.timezone", { timezone: timeZone.replaceAll("_", " ") })}
                  onValueChange={(value) => value && change({ time: value })}
                />
                <SelectField
                  size="lg"
                  label={t("reports.send.format")}
                  options={FORMATS.map((value) => ({ value, label: t(`reports.download.${value}`) }))}
                  value={form.format}
                  onValueChange={(value) => value && change({ format: value as TReportFormat })}
                />
              </div>
              <PeopleField
                workspaceSlug={workspaceSlug}
                label={t("reports.send.people")}
                placeholder={t("reports.send.people_placeholder")}
                hint={t("reports.send.people_hint")}
                error={errors.people}
                value={form.people}
                onChange={(people) => change({ people })}
              />
              {!seesAll && emails && (
                <p className="text-body-sm-regular break-words text-secondary">
                  {t("reports.send.also_to", { emails })}
                </p>
              )}
              {seesAll && (
                <InputField
                  size="lg"
                  orientation="vertical"
                  name="emails"
                  autoComplete="off"
                  inputMode="email"
                  label={t("reports.send.emails")}
                  placeholder={t("reports.send.emails_placeholder")}
                  hint={t("reports.send.emails_hint")}
                  value={emails}
                  error={errors.emails}
                  onChange={(e) => {
                    setEmails(e.target.value);
                    setErrors({});
                  }}
                />
              )}
              <div className="flex flex-col gap-3">
                <CheckboxField
                  size="lg"
                  name="skips_empty"
                  label={t("reports.send.skips_empty")}
                  checked={form.skips_empty}
                  onCheckedChange={(checked) => change({ skips_empty: checked })}
                />
                {schedule && (
                  <CheckboxField
                    size="lg"
                    name="is_paused"
                    label={t("reports.send.pause")}
                    checked={isPaused}
                    onCheckedChange={setIsPaused}
                  />
                )}
              </div>
              <div className="flex flex-col gap-1 rounded-lg bg-layer-1 px-3 py-2.5 text-body-sm-regular text-secondary">
                <p aria-live="polite">{getStatus()}</p>
                {schedule?.last_sent_at && (
                  <p className="text-body-xs-regular text-tertiary">
                    {t("reports.send.last_sent", { time: formatAgo(schedule.last_sent_at) })}
                  </p>
                )}
                {hasChanges && (
                  <p className="text-body-xs-regular text-tertiary">{t("reports.send.unsaved_changes")}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  label={t("reports.send.test")}
                  loading={busy === "test"}
                  onClick={() => void handleTest()}
                />
                {schedule && (
                  <Button
                    variant="secondary"
                    size="md"
                    stretch="auto"
                    label={t("reports.send.stop")}
                    onClick={() => setIsStopping(true)}
                  />
                )}
              </div>
            </div>
          </DialogBody>
        </DialogMain>
        <DialogActions>
          <Button variant="secondary" size="md" stretch="auto" label={t("time.form.cancel")} onClick={onClose} />
          <Button
            type="submit"
            variant="primary"
            size="md"
            stretch="auto"
            label={t(getSubmitLabel())}
            loading={busy === "save"}
          />
        </DialogActions>
      </form>
      <OutsideWarning
        emails={outside}
        hasAmounts={saved ? hasAmounts(saved.definition) : false}
        isSending={busy === "save"}
        onClose={() => setOutside(undefined)}
        onConfirm={() => void save(true)}
      />
      <ConfirmDialog
        isOpen={isStopping}
        title={t("reports.send.stop_title")}
        content={t("reports.send.stop_description")}
        primaryButtonText={{ loading: t("reports.send.stop"), default: t("reports.send.stop") }}
        secondaryButtonText={t("reports.send.outside_back")}
        isSubmitting={busy === "stop"}
        handleClose={() => setIsStopping(false)}
        handleSubmit={handleStop}
      />
    </>
  );
});

/** Sends a report by email, every day, week or month. */
export function ScheduleDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;
  const { workspaceSlug, report, title, onClose } = formProps;
  // hooks
  const { t } = useTranslation();
  const { data: schedule, error, mutate } = useReportSchedule(workspaceSlug, isOpen ? report.id : undefined);

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        {schedule === undefined ? (
          <DialogMain>
            <DialogHeader>
              <DialogHeading>
                <DialogTitle>{title ?? t("reports.send.title")}</DialogTitle>
              </DialogHeading>
            </DialogHeader>
            <DialogBody>{error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />}</DialogBody>
          </DialogMain>
        ) : (
          <ScheduleForm {...formProps} schedule={schedule} />
        )}
      </DialogContent>
    </Dialog>
  );
}
