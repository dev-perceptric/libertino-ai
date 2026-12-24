/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateRangeSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientReportList } from "@plane/types";
// components
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
import { useDaysText } from "@/components/reports/helper";
import { useSpanName } from "@/components/reports/span-name";
import { toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { clientReportsService, useReloadClientReports } from "@/hooks/use-client-reports";
// services
import type { TClientReportProblem } from "@/services/client-reports.service";
// local imports
import { getClientReportUrl } from "./helper";

const OTHER = "other";
const MONTHS = 12;

type TDays = { first_day: string; last_day: string };

/** The month before this one, then this one, then the ones before those. */
const getMonths = (): TDays[] => {
  const now = new Date();
  const back = [1, 0, ...Array.from({ length: MONTHS - 1 }, (_, index) => index + 2)];
  return back.map((count) => {
    const [year, month] = [now.getFullYear(), now.getMonth() - count];
    return {
      first_day: toPayloadDate(new Date(year, month, 1)),
      last_day: toPayloadDate(new Date(year, month + 1, 0)),
    };
  });
};

type Props = {
  workspaceSlug: string;
  /** The clients this person can make one for */
  clients: TClientReportList["can_make"];
  /** Already known on the page of a client */
  clientId?: string;
  onClose: () => void;
};

function MakeForm(props: Props) {
  const { workspaceSlug, clients, clientId, onClose } = props;
  // states
  const [client, setClient] = useState(clientId ?? (clients.length === 1 ? clients[0]?.client_id : undefined));
  const [months] = useState(getMonths);
  const [picked, setPicked] = useState(months[0]?.first_day ?? OTHER);
  const [range, setRange] = useState<{ from: Date | null; to: Date | null }>({ from: null, to: null });
  const [problem, setProblem] = useState<TClientReportProblem>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const router = useAppRouter();
  const { t } = useTranslation();
  const getSpanName = useSpanName();
  const getDaysText = useDaysText();
  const reload = useReloadClientReports();
  const { data: userProfile } = useUserProfile();
  // derived values
  const days =
    picked === OTHER
      ? range.from && range.to && { first_day: toPayloadDate(range.from), last_day: toPayloadDate(range.to) }
      : months.find(({ first_day }) => first_day === picked);
  const field = problem?.field;
  const isAboutDays = field === "first_day" || field === "last_day";
  const isAboutClient = field === "client_id";

  const open = (reportId: string) => {
    void reload();
    onClose();
    router.push(getClientReportUrl(workspaceSlug, reportId));
  };

  const handleSubmit = async () => {
    if (!client) return setProblem({ field: "client_id", error: t("client_reports.make.client_required") });
    if (!days) return setProblem({ field: "first_day", error: t("client_reports.make.dates_required") });
    setProblem(undefined);
    setIsSaving(true);
    try {
      const report = await clientReportsService.create(workspaceSlug, { client_id: client, ...days });
      open(report.id);
    } catch (error) {
      const answer = (error ?? {}) as TClientReportProblem;
      if (answer.code === "exists" && answer.id) {
        setToast({ type: "info", title: t("client_reports.make.exists") });
        open(answer.id);
        return;
      }
      setProblem({
        ...answer,
        error: answer.error ?? `${t("client_reports.make.failed")}. ${t("client_portal.common.try_again")}`,
      });
      setIsSaving(false);
    }
  };

  return (
    <DialogForm
      title={t("client_reports.make.title")}
      description={t("client_reports.make.about")}
      submitLabel={t("client_reports.make.submit")}
      isSaving={isSaving}
      error={isAboutDays || isAboutClient ? undefined : problem?.error}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      {!clientId && (
        <SelectField
          size="lg"
          label={t("client_reports.make.client")}
          placeholder={t("client_reports.make.pick_client")}
          options={clients.map(({ client_id: value, name }) => ({ value, label: name }))}
          value={client ?? null}
          error={isAboutClient ? problem?.error : undefined}
          onValueChange={(value) => {
            setClient(value ?? undefined);
            setProblem(undefined);
          }}
        />
      )}
      <SelectField
        size="lg"
        label={t("client_reports.make.month")}
        options={[
          ...months.map(({ first_day, last_day }) => ({ value: first_day, label: getSpanName(first_day, last_day) })),
          { value: OTHER, label: t("client_reports.make.other") },
        ]}
        value={picked}
        onValueChange={(value) => {
          setPicked(value ?? OTHER);
          setProblem(undefined);
        }}
      />
      {(picked === OTHER || isAboutDays) && (
        <div className="flex flex-col gap-1.5" data-wrong={isAboutDays || undefined}>
          {picked === OTHER && (
            <>
              <span className="text-body-xs-medium text-secondary">{t("client_reports.make.dates")}</span>
              <DateRangeSelect
                variant="select-lg"
                placeholder={t("reports.period.pick_dates")}
                value={range}
                onChange={(value) => {
                  setRange({ from: value.from ?? null, to: value.to ?? null });
                  setProblem(undefined);
                }}
                formatLabel={({ from, to }) =>
                  from && to ? getDaysText({ start: toPayloadDate(from), end: toPayloadDate(to) }) : ""
                }
                weekStartsOn={userProfile?.start_of_the_week}
                icon={<CalendarOutline />}
              />
            </>
          )}
          {isAboutDays && (
            <p role="alert" className="text-caption-md-regular text-danger-primary">
              {problem?.error}
            </p>
          )}
        </div>
      )}
    </DialogForm>
  );
}

/** For whom and about which days. One that's there already opens by itself. */
export function MakeReportDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...form } = props;
  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <MakeForm {...form} />
    </FormDialog>
  );
}
