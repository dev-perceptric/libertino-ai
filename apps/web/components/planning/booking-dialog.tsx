/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { CalendarOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { DateRangeSelect, DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TActivityValue, TBooking, TBookingDivide, TPlan, TPlanProject } from "@plane/types";
import {
  addDays,
  canBookOn,
  canBookOthers,
  dayNumber,
  getBalance,
  getDayLoads,
  guessBooking,
  takeOver,
} from "@plane/utils";
// components
import { getLineToSend, keepLine } from "@/components/left-to-plan/line";
import { LineField } from "@/components/left-to-plan/line-field";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
import { useAwayHint } from "@/components/time-off/away-hint";
import { parseDay, toPayloadDate, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useUser, useUserProfile } from "@/hooks/store/user";
import useDebounce from "@/hooks/use-debounce";
import { useLineRooms } from "@/hooks/use-left-to-plan";
import { usePlan } from "@/hooks/use-planning";
// services
import { ProjectService } from "@/services/project";
// local imports
import { AwayOnDays } from "./away-on-days";
import type { TNewBooking } from "./board";
import {
  DAYS_IN_WEEK,
  findRow,
  getBookableProjects,
  getRowId,
  isPlaceholder,
  MINUTES_IN_HOUR,
  toBooked,
  usePlanText,
} from "./helper";
import type { TPlanChange } from "./use-plan-change";

const projectService = new ProjectService();

/** What's known about a booking before anyone fills it in. */
export type TStartBooking = Partial<TNewBooking> & { service_id?: string };

export type TBookingForm = { booking: TBooking } | { initial: TStartBooking | null };

type Props = {
  workspaceSlug: string;
  plan: TPlan;
  form: TBookingForm;
  changes: TPlanChange;
  /** Days on the calendar when nothing is picked yet. */
  defaultDay: string;
  onClose: () => void;
  onDelete: (booking: TBooking) => void;
  onPick: (booking: TBooking) => void;
};

type TValues = {
  ids: string[];
  project_id: string | null;
  first_day: string;
  last_day: string;
  divide: TBookingDivide;
  /** As typed. */
  hours: string;
  is_firm: boolean;
  issue: { id: string; label: string } | null;
  /** The budget line. Undefined: nobody picked one, so the server does. */
  service_id: string | null | undefined;
  note: string;
  repeat: "never" | "week" | "month";
  until: string;
};

type TErrors = Partial<Record<"ids" | "project_id" | "days" | "hours", string>>;

const DIVIDES: readonly TBookingDivide[] = ["full", "per_day", "total"];
const REPEATS: readonly TValues["repeat"][] = ["never", "week", "month"];
const WEEKS_OF_REPEATS = 12;
/** What the server lets one booking and one look at the plan be. */
const MAX_DAYS = 731;
const MAX_PLAN_DAYS = 189;
const MAX_DAY_MINUTES = 24 * MINUTES_IN_HOUR;
const NOTE_LENGTH = 500;
const SEARCH_AFTER = 300;
const NEVER_DRAGGING = { current: false };

/** Two people can change the days of one booking, but a mix of both would be days that nobody picked. */
const TOGETHER: readonly (readonly (keyof TValues)[])[] = [
  ["first_day", "last_day"],
  ["divide", "hours"],
  ["project_id", "issue", "service_id"],
];

/** People type "1.5" and "1,5". */
const toMinutes = (hours: string) => Math.round(Number(hours.trim().replace(",", ".")) * MINUTES_IN_HOUR);

/** `onlyId` is the reader, when they can't book anyone else. */
const toValues = (form: TBookingForm, defaultDay: string, onlyId?: string): TValues => {
  if ("booking" in form) {
    const { booking } = form;
    return {
      ids: [getRowId(booking)],
      project_id: booking.project_id,
      first_day: booking.first_day,
      last_day: booking.last_day,
      divide: booking.divide,
      hours: booking.minutes ? String(booking.minutes / MINUTES_IN_HOUR) : "",
      is_firm: booking.is_firm,
      issue: booking.work_item,
      service_id: booking.service_id ?? null,
      note: booking.note,
      repeat: "never",
      until: addDays(booking.last_day, WEEKS_OF_REPEATS * DAYS_IN_WEEK),
    };
  }
  const { initial } = form;
  const last = initial?.last_day ?? defaultDay;
  return {
    ids: [initial?.rowId ?? onlyId].filter((id) => id !== undefined),
    project_id: initial?.project_id ?? null,
    first_day: initial?.first_day ?? defaultDay,
    last_day: last,
    divide: "full",
    hours: "",
    is_firm: true,
    issue: null,
    service_id: initial?.service_id,
    note: "",
    repeat: "never",
    until: addDays(last, WEEKS_OF_REPEATS * DAYS_IN_WEEK),
  };
};

/** Hours and days of what's in the form, and who'd be over because of it. */
const getSums = (plan: TPlan, values: TValues, minutes: number | null, own: string | undefined) => {
  const at = dayNumber(values.first_day) - dayNumber(plan.first);
  const days = dayNumber(values.last_day) - dayNumber(values.first_day) + 1;
  if (at < 0 || at + days > plan.days) return null;
  const how = { divide: values.divide, minutes } as const;
  const rows = values.ids.flatMap((id) => {
    const row = findRow(plan, id);
    if (!row) return [];
    const { from, hours } = guessBooking(
      plan,
      { ...how, first_day: values.first_day, last_day: values.last_day } as TBooking,
      isPlaceholder(plan, id) ? { user_id: null, placeholder_id: id } : { user_id: id, placeholder_id: null }
    );
    const others = plan.bookings.filter((booking) => getRowId(booking) === id && booking.id !== own);
    const loads = getDayLoads({ ...row, room: row.room ?? [] }, [...others, { from, hours, is_firm: true }]).slice(
      at,
      at + days
    );
    const { free, daysOver } = row.room ? getBalance(loads) : { free: 0, daysOver: 0 };
    return [{ name: row.name, hours, over: Math.max(0, -free), daysOver }];
  });
  const worked = Array.from({ length: days }, (_, place) => rows.some(({ hours }) => hours[place]));
  return {
    minutes: rows.reduce((sum, { hours }) => sum + hours.reduce((all, day) => all + day, 0), 0),
    longest: Math.max(0, ...rows.flatMap(({ hours }) => hours)),
    days: worked.filter(Boolean).length,
    // A maybe doesn't count against anyone's hours
    over: values.is_firm ? rows.filter(({ over, daysOver }) => over || daysOver) : [],
  };
};

const BookingFields = observer(function BookingFields(props: Props) {
  const { workspaceSlug, plan, form, changes, defaultDay, onClose, onDelete, onPick } = props;
  // What's in the form comes from this one. Only its version goes along when saving, so a change of someone else in the
  // meantime is noticed
  const [booking, setBooking] = useState("booking" in form ? form.booking : undefined);
  const live = plan.bookings.find(({ id }) => id === booking?.id) ?? booking;
  // store hooks
  const { data: reader } = useUser();
  const { data: userProfile } = useUserProfile();
  // states
  const [values, setValues] = useState(() =>
    toValues(form, defaultDay, plan.people.find(({ id }) => id === reader?.id && !canBookOthers(plan))?.id)
  );
  const [errors, setErrors] = useState<TErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  const [splitOn, setSplitOn] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // refs
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  // hooks
  const { contains } = useFilter();
  const { t } = useTranslation();
  const text = usePlanText();
  const getAwayHint = useAwayHint();
  const formatDuration = useDuration();
  const query = useDebounce(search, SEARCH_AFTER);
  // derived values
  const isReadOnly = Boolean(live && !live.can_change);
  const days = dayNumber(values.last_day) - dayNumber(values.first_day) + 1;
  const minutes = values.divide === "full" || !(toMinutes(values.hours) > 0) ? null : toMinutes(values.hours);
  const isOnBoard = values.first_day >= plan.first && dayNumber(values.last_day) < dayNumber(plan.first) + plan.days;
  // Hours outside of the board come from the server, so the sum is right there too
  const { data: elsewhere } = usePlan(
    workspaceSlug,
    { first: values.first_day, days },
    { canView: !isOnBoard && days <= MAX_PLAN_DAYS, isDragging: NEVER_DRAGGING }
  );
  const sums = getSums(isOnBoard ? plan : (elsewhere ?? plan), values, minutes, booking?.id);
  const people = [
    ...plan.people.filter(({ id, has_left: hasLeft }) => !hasLeft || values.ids.includes(id)),
    ...plan.placeholders,
  ].filter(({ id }) => canBookOn(plan, id, reader?.id) || values.ids.includes(id));
  const getPersonProps = ({ id }: { id: string }) => {
    const hint = getAwayHint(id);
    return hint ? { trailing: <span className="text-caption-md-regular text-tertiary">{hint}</span> } : {};
  };
  const bookable = getBookableProjects(plan, values.ids, reader?.id);
  const own = plan.projects.find(({ id }) => id === booking?.project_id);
  const projects = own && !bookable.includes(own) ? [own, ...bookable] : bookable;
  const { data: found } = useSWR(
    values.project_id && !isReadOnly ? `PLAN_WORK_ITEMS_${workspaceSlug}_${values.project_id}_${query}` : null,
    () =>
      projectService.projectIssuesSearch(workspaceSlug, values.project_id ?? "", {
        search: query,
        workspace_search: false,
      }),
    { keepPreviousData: true }
  );
  const { data: lines, isLoading: isLoadingLines } = useLineRooms(
    workspaceSlug,
    values.project_id && !isReadOnly && days <= MAX_DAYS
      ? {
          project: values.project_id,
          issue: values.issue?.id,
          user: values.ids.filter((id) => !isPlaceholder(plan, id)),
          placeholder: values.ids.filter((id) => isPlaceholder(plan, id)),
          first: values.first_day,
          last: values.last_day,
          divide: values.divide,
          minutes: minutes ?? undefined,
          booking: booking?.id,
        }
      : null
  );
  const workItems = (found ?? []).map((item) => ({
    id: item.id,
    label: `${item.project__identifier}-${item.sequence_id} ${item.name}`,
  }));

  const savedLine = booking && (booking.service_id ?? null);

  const change = (next: Partial<TValues>) => {
    setValues((current) => ({ ...current, ...next }));
    setErrors({});
  };

  /** Other work can be for another client, so it can also be on another budget. */
  const changeWork = (next: Pick<TValues, "issue"> & { project_id?: string | null }) =>
    change({ ...next, service_id: keepLine(values.service_id, savedLine) });

  /** Someone else changed it first. What was typed stays, and the rest shows what they made of it. */
  const handleNewPlan = (newer: TPlan) => {
    if (!isOpen.current || !booking) return;
    const now = newer.bookings.find(({ id }) => id === booking.id);
    if (!now) {
      onClose();
      return;
    }
    setBooking(now);
    setSplitOn(null);
    setValues((typed) =>
      takeOver(typed, toValues({ booking }, defaultDay), toValues({ booking: now }, defaultDay), TOGETHER)
    );
  };

  const isDayTooLong =
    minutes !== null && (values.divide === "per_day" ? minutes : (sums?.longest ?? 0)) > MAX_DAY_MINUTES;
  const getHoursError = () => {
    if (values.divide === "full") return undefined;
    if (!minutes) return t("planning.form.hours_required");
    return isDayTooLong ? t("planning.form.hours_too_many") : undefined;
  };

  const validate = (): TErrors => ({
    ...(!values.ids.length && { ids: t("planning.form.who_required") }),
    ...(!values.project_id && { project_id: t("planning.form.project_required") }),
    ...(days > MAX_DAYS && { days: t("planning.form.too_long") }),
    ...(getHoursError() && { hours: getHoursError() }),
  });

  const describeNew = (projectName: string) => {
    const [id = ""] = values.ids;
    return values.ids.length > 1
      ? t("planning.book.done_many", { count: values.ids.length, project: projectName })
      : t("planning.book.done", { name: findRow(plan, id)?.name ?? "", project: projectName });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const missing = validate();
    setErrors(missing);
    const { project_id } = values;
    if (Object.keys(missing).length || !project_id) return;
    const isAsItWas =
      booking?.project_id === project_id &&
      booking.work_item?.id === values.issue?.id &&
      savedLine === values.service_id;
    // While other lines are on their way, the ones on screen are of what was picked before
    const line = isAsItWas ? undefined : getLineToSend(values.service_id, isLoadingLines ? undefined : lines);
    const payload = {
      project_id,
      first_day: values.first_day,
      last_day: values.last_day,
      divide: values.divide,
      minutes,
      is_firm: values.is_firm,
      note: values.note.trim(),
      issue_id: values.issue?.id ?? null,
      ...(line !== undefined && { service_id: line }),
      ...(values.repeat !== "never" && { repeat: { every: values.repeat, until: values.until } }),
    };
    const project = plan.projects.find(({ id }) => id === project_id)?.name ?? "";
    const [id = ""] = values.ids;
    setIsSaving(true);
    const answer = await changes.change({
      booking,
      request: (service, span, { scope, add_people }) =>
        booking
          ? service.changeBooking(workspaceSlug, span, booking, scope, {
              ...payload,
              ...(id !== getRowId(booking) && toBooked(plan, id)),
              add_people,
            })
          : service.book(workspaceSlug, span, {
              ...payload,
              user_ids: values.ids.filter((one) => !isPlaceholder(plan, one)),
              placeholder_ids: values.ids.filter((one) => isPlaceholder(plan, one)),
              add_people,
            }),
      done: ({ left_out: leftOut }) => ({
        title: booking ? t("planning.form.saved") : describeNew(project),
        message: leftOut ? t("planning.form.left_out", { count: leftOut }) : undefined,
      }),
      onNewPlan: handleNewPlan,
    });
    if (answer) onClose();
    else setIsSaving(false);
  };

  const handleSplit = async () => {
    if (!booking || !splitOn) return;
    setIsSaving(true);
    const answer = await changes.change({
      request: (service, span) =>
        service.changeBookings(workspaceSlug, span, {
          action: "split",
          bookings: [{ id: booking.id, version: booking.version }],
          on: splitOn,
        }),
      done: () => ({ title: t("planning.change.split_done") }),
      onNewPlan: handleNewPlan,
    });
    if (answer) onClose();
    else setIsSaving(false);
  };

  const formatValue = (field: string, value: TActivityValue) => {
    if (field === "divide" && typeof value === "string") return t(`planning.form.${value}`);
    if (field === "minutes" && typeof value === "number") return formatDuration(value);
    if (field.endsWith("_day") && typeof value === "string") return text.formatDay(value);
    return undefined;
  };

  const renderDate = (
    label: string,
    value: string,
    onChange: (day: string) => void,
    minDate?: Date,
    maxDate?: Date
  ) => (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="mb-1.5 text-body-sm-medium text-primary">{label}</legend>
      <DateSelect
        variant="select-md"
        className="w-full max-w-none"
        // The field formats its label in English, so the day goes in ready-made, as quoted text
        formatToken={`'${text.formatRangeWithYear(value, value).replaceAll("'", "''")}'`}
        value={parseDay(value)}
        onChange={(day) => day && onChange(toPayloadDate(day))}
        minDate={minDate}
        maxDate={maxDate}
        weekStartsOn={userProfile.start_of_the_week}
        icon={<CalendarOutline />}
      />
    </fieldset>
  );

  if (booking && splitOn)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{t("planning.change.split")}</DialogTitle>
              <DialogDescription>{text.formatRangeWithYear(booking.first_day, booking.last_day)}</DialogDescription>
            </DialogHeading>
          </DialogHeader>
          <DialogBody>
            <div className="pb-1">
              {renderDate(
                t("planning.change.split_on"),
                splitOn,
                setSplitOn,
                parseDay(addDays(booking.first_day, 1)),
                parseDay(booking.last_day)
              )}
            </div>
          </DialogBody>
        </DialogMain>
        <DialogActions>
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("client_portal.common.cancel")}
            onClick={() => setSplitOn(null)}
          />
          <Button
            variant="primary"
            size="lg"
            stretch="auto"
            label={t("planning.change.split")}
            loading={isSaving}
            onClick={() => void handleSplit()}
          />
        </DialogActions>
      </div>
    );

  const project = plan.projects.find(({ id }) => id === values.project_id);

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t(booking ? "planning.book.edit" : "planning.book.title")}</DialogTitle>
            {isReadOnly && <DialogDescription>{t("planning.form.read_only")}</DialogDescription>}
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          {isReadOnly && live ? (
            <BookingFacts plan={plan} booking={live} />
          ) : (
            <div className="flex flex-col gap-5 pb-1">
              {booking ? (
                <ComboboxField<string, (typeof people)[number]>
                  size="lg"
                  label={t("planning.form.who")}
                  items={people}
                  value={values.ids[0] ?? null}
                  onValueChange={(id) => id && change({ ids: [id] })}
                  getItemValue={(person) => person.id}
                  getItemLabel={(person) => person.name}
                  getItemProps={getPersonProps}
                  filter={(person, typed) => contains(person.name, typed)}
                  empty={t("common.search.no_matches_found")}
                  searchLabel={t("planning.form.find")}
                  placeholder={t("planning.form.find")}
                  error={errors.ids}
                />
              ) : (
                <ComboboxField<string, (typeof people)[number]>
                  multiple
                  size="lg"
                  label={t("planning.form.who")}
                  items={people}
                  value={values.ids}
                  onValueChange={(ids) => change({ ids })}
                  getItemValue={(person) => person.id}
                  getItemLabel={(person) => person.name}
                  getItemProps={getPersonProps}
                  filter={(person, typed) => contains(person.name, typed)}
                  empty={t("common.search.no_matches_found")}
                  searchLabel={t("planning.form.find")}
                  placeholder={t("planning.form.find")}
                  selectAllLabel={t("planning.filter.select_all")}
                  overflowLabel={(count) => t("planning.filter.more", { count })}
                  error={errors.ids}
                />
              )}
              <ComboboxField<string, TPlanProject>
                size="lg"
                label={t("planning.form.project")}
                items={projects}
                value={values.project_id}
                onValueChange={(id) => changeWork({ project_id: id, issue: null })}
                getItemValue={(option) => option.id}
                getItemLabel={(option) => option.name}
                filter={(option, typed) => contains(option.name, typed)}
                empty={t("planning.book.no_project")}
                searchLabel={t("planning.book.pick_project")}
                placeholder={t("planning.book.pick_project")}
                error={errors.project_id}
              />
              <LineField
                data={values.project_id ? lines : undefined}
                value={values.service_id}
                saved={booking?.service_id}
                isRepeating={values.repeat !== "never"}
                last={values.last_day}
                onChange={(service_id) => change({ service_id })}
              />
              <fieldset className="flex min-w-0 flex-col">
                <legend className="mb-1.5 text-body-sm-medium text-primary">{t("planning.form.days")}</legend>
                <DateRangeSelect
                  variant="select-md"
                  className="w-full max-w-none"
                  value={{ from: parseDay(values.first_day), to: parseDay(values.last_day) }}
                  onChange={({ from, to }) =>
                    from && to && change({ first_day: toPayloadDate(from), last_day: toPayloadDate(to) })
                  }
                  formatLabel={() => text.formatRangeWithYear(values.first_day, values.last_day)}
                  weekStartsOn={userProfile.start_of_the_week}
                  icon={<CalendarOutline />}
                />
                {errors.days && (
                  <p role="alert" className="mt-1.5 text-caption-md-regular text-danger-primary">
                    {errors.days}
                  </p>
                )}
                <AwayOnDays
                  workspaceSlug={workspaceSlug}
                  personIds={values.ids}
                  first={values.first_day}
                  last={values.last_day}
                />
              </fieldset>
              <div className="flex flex-col gap-2">
                <span className="text-body-sm-medium text-primary">{t("planning.form.hours")}</span>
                <div className="flex flex-wrap items-start gap-3">
                  <Tabs
                    variant="contained"
                    stretch="auto"
                    value={values.divide}
                    onValueChange={(divide) => change({ divide: divide as TBookingDivide })}
                  >
                    <TabsList aria-label={t("planning.form.hours")}>
                      {DIVIDES.map((divide) => (
                        <Tab key={divide} value={divide} label={t(`planning.form.${divide}`)} />
                      ))}
                    </TabsList>
                  </Tabs>
                  {values.divide !== "full" && (
                    <div className="w-40">
                      <InputField
                        size="lg"
                        orientation="vertical"
                        name="hours"
                        inputMode="decimal"
                        autoComplete="off"
                        aria-label={t(`planning.form.${values.divide}`)}
                        value={values.hours}
                        error={errors.hours}
                        onChange={(event) => change({ hours: event.target.value })}
                      />
                    </div>
                  )}
                </div>
                <div aria-live="polite" className="flex flex-col gap-0.5">
                  {sums && sums.minutes > 0 && (
                    <p className="text-body-xs-regular text-secondary">
                      {t("planning.form.sum", { hours: formatDuration(sums.minutes), count: sums.days })}
                    </p>
                  )}
                  {sums?.over.map(({ name, over, daysOver }) => (
                    <p key={name} className="text-body-xs-regular text-danger-primary">
                      {over
                        ? t("planning.form.over", { name, hours: formatDuration(over) })
                        : t("planning.form.days_over", { name, count: daysOver })}
                    </p>
                  ))}
                </div>
              </div>
              <span className="-mx-2">
                <SwitchField
                  switchSize="md"
                  size="lg"
                  label={t("planning.form.maybe")}
                  description={t("planning.form.maybe_about")}
                  checked={!values.is_firm}
                  onCheckedChange={(isMaybe) => change({ is_firm: !isMaybe })}
                />
              </span>
              {project?.can_open && (
                <ComboboxField<string, { id: string; label: string }>
                  size="lg"
                  label={t("planning.form.work_item")}
                  items={
                    values.issue && !workItems.some(({ id }) => id === values.issue?.id)
                      ? [values.issue, ...workItems]
                      : workItems
                  }
                  filteredItems={workItems}
                  value={values.issue?.id ?? null}
                  onValueChange={(id) => changeWork({ issue: workItems.find((item) => item.id === id) ?? null })}
                  onInputValueChange={(typed, details) => {
                    // Closing the list clears its search too, which must not start a new one
                    if (details.reason === "input-change") setSearch(typed);
                  }}
                  getItemValue={(item) => item.id}
                  getItemLabel={(item) => item.label}
                  empty={t("common.search.no_matches_found")}
                  searchLabel={t("planning.form.work_item_find")}
                  placeholder={t("planning.form.work_item_find")}
                />
              )}
              {!booking?.series_id && (
                <div className="flex flex-wrap gap-4">
                  <SelectField
                    size="lg"
                    width="fit"
                    label={t("planning.form.repeat.label")}
                    options={REPEATS.map((value) => ({ value, label: t(`planning.form.repeat.${value}`) }))}
                    value={values.repeat}
                    onValueChange={(repeat) => change({ repeat: (repeat ?? "never") as TValues["repeat"] })}
                  />
                  {values.repeat !== "never" &&
                    renderDate(
                      t("planning.form.repeat.until"),
                      values.until,
                      (until) => change({ until }),
                      parseDay(values.last_day)
                    )}
                </div>
              )}
              <TextAreaField
                size="lg"
                autoResize
                maxRows={6}
                name="note"
                label={t("planning.form.note")}
                maxLength={NOTE_LENGTH}
                value={values.note}
                onChange={(event) => change({ note: event.target.value })}
              />
              {booking && <BookingHistory workspaceSlug={workspaceSlug} booking={booking} formatValue={formatValue} />}
            </div>
          )}
        </DialogBody>
      </DialogMain>
      <DialogActions>
        {booking && !isReadOnly && (
          <span className="mr-auto">
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="lg"
                    aria-label={t("planning.form.more")}
                    icon={<Icon icon={MoreHorizontalOutline} />}
                  />
                }
              />
              <MenuContent side="top" align="start">
                {booking.first_day !== booking.last_day && (
                  <MenuItem
                    label={t("planning.change.split")}
                    onClick={() => setSplitOn(addDays(booking.first_day, 1))}
                  />
                )}
                <MenuItem
                  label={t("planning.change.pick")}
                  onClick={() => {
                    onPick(booking);
                    onClose();
                  }}
                />
                <MenuItem
                  variant="danger"
                  label={t("planning.change.delete")}
                  onClick={() => {
                    onClose();
                    onDelete(booking);
                  }}
                />
              </MenuContent>
            </Menu>
          </span>
        )}
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t(isReadOnly ? "close" : "client_portal.common.cancel")}
          onClick={onClose}
        />
        {!isReadOnly && (
          <Button
            type="submit"
            variant="primary"
            size="lg"
            stretch="auto"
            label={t("client_portal.common.save")}
            loading={isSaving}
          />
        )}
      </DialogActions>
    </form>
  );
});

/** Who changed what on this booking, once someone asks for it. */
function BookingHistory(props: {
  workspaceSlug: string;
  booking: TBooking;
  formatValue: (field: string, value: TActivityValue) => string | undefined;
}) {
  const { workspaceSlug, booking, formatValue } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();

  if (!isOpen)
    return (
      <span className="-ml-2 self-start">
        <Button
          variant="ghost"
          size="md"
          stretch="auto"
          label={t("planning.form.history")}
          onClick={() => setIsOpen(true)}
        />
      </span>
    );
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-body-sm-medium text-primary">{t("planning.form.history")}</h3>
      <RecordActivityList
        workspaceSlug={workspaceSlug}
        recordType="booking"
        recordId={booking.id}
        fieldLabel={(field) => t(`planning.fields.${field}`)}
        formatValue={formatValue}
      />
    </section>
  );
}

/** A booking for someone who can't change it. */
function BookingFacts(props: { plan: TPlan; booking: TBooking }) {
  const { plan, booking } = props;
  // hooks
  const { t } = useTranslation();
  const text = usePlanText();
  const formatDuration = useDuration();
  // derived values
  const facts = [
    { label: t("planning.form.who"), value: findRow(plan, getRowId(booking))?.name },
    {
      label: t("planning.form.project"),
      value: plan.projects.find(({ id }) => id === booking.project_id)?.name ?? t("planning.private_project"),
    },
    { label: t("planning.form.days"), value: text.formatRangeWithYear(booking.first_day, booking.last_day) },
    { label: t("planning.form.hours"), value: formatDuration(booking.all_minutes) },
    { label: t("planning.fields.work_item"), value: booking.work_item?.label },
    { label: t("planning.form.note"), value: booking.note },
  ].filter(({ value }) => value);

  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 pb-1">
      {facts.map(({ label, value }) => (
        <div key={label} className="contents">
          <dt className="text-body-xs-regular text-tertiary">{label}</dt>
          <dd className="min-w-0 text-body-xs-regular break-words text-primary">{value}</dd>
        </div>
      ))}
      {!booking.is_firm && (
        <p className="col-span-2 text-body-xs-regular text-secondary">{t("planning.form.maybe_about")}</p>
      )}
    </dl>
  );
}

/** Everything about one booking: a new one, or one that's there. */
export function BookingDialog(props: Omit<Props, "form"> & { form: TBookingForm | null }) {
  const { form, onClose } = props;

  return (
    <Dialog open={Boolean(form)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm">{form && <BookingFields {...props} form={form} />}</DialogContent>
    </Dialog>
  );
}
