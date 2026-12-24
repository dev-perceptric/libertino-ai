/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { sortBy } from "lodash-es";
import { observer } from "mobx-react";
import Link from "next/link";
import useSWR from "swr";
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
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { CalendarOutline, CloseCircleOutline, InfoOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TFinishCheck, TOpenThing } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { parseDay, showTimeError, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import type { TBudgetReader } from "@/services/budget.service";
import { BudgetService } from "@/services/budget.service";
import type { TRequestError } from "@/services/read-answer";
// local imports
import { ChoiceField } from "./choice-field";
import { useMoney } from "./helper";

const budgetService = new BudgetService();

const LINK =
  "rounded-sm text-accent-primary outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid";

type Props = {
  workspaceSlug: string;
  budget: TBudgetDetail;
  reader: TBudgetReader;
  onSaved: (budget: TBudgetDetail) => void;
  onClose: () => void;
};

/** The words for something that's open. Other modules bring their own, and one without any still gets its number. */
const useOpenText = () => {
  const { t } = useTranslation();
  return ({ text_key: key, count }: TOpenThing) => {
    const text = t(key, { count });
    return text === key ? t("budget_actions.open.other", { count }) : text;
  };
};

/** Things that are still open, the ones that hold it up first. */
function OpenThings(props: { things: TOpenThing[]; currency: string }) {
  const { things, currency } = props;
  const { t } = useTranslation();
  const getText = useOpenText();
  const formatMoney = useMoney();

  if (!things.length) return <p className="text-body-sm-regular text-secondary">{t("budget_actions.nothing_open")}</p>;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-body-sm-medium text-primary">{t("budget_actions.still_open")}</h3>
      <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
        {sortBy(things, ({ blocks }) => !blocks).map((thing) => {
          const { key, blocks, amount, items, count, url } = thing;
          const Icon = blocks ? CloseCircleOutline : InfoOutline;
          const more = count - items.length;
          return (
            <li key={key} className="flex gap-2.5 px-4 py-3">
              <Icon
                aria-hidden="true"
                className={`mt-0.5 size-4 shrink-0 ${blocks ? "text-danger-primary" : "text-tertiary"}`}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex flex-wrap justify-between gap-x-3 text-body-sm-medium text-primary">
                  {getText(thing)}
                  {amount && <span className="tabular-nums">{formatMoney(amount, currency)}</span>}
                </span>
                {blocks && (
                  <span className="text-body-xs-regular text-danger-primary">{t("budget_actions.blocks")}</span>
                )}
                <ul className="flex flex-col gap-0.5 text-body-xs-regular break-words text-secondary">
                  {items.map((item, place) => (
                    // Two timers can be on the same work
                    // eslint-disable-next-line react/no-array-index-key
                    <li key={`${item.label}_${place}`}>
                      {item.url ? (
                        <Link href={item.url} target="_blank" className={LINK}>
                          {item.label}
                        </Link>
                      ) : (
                        item.label
                      )}
                    </li>
                  ))}
                  {more > 0 && items.length > 0 && <li>{t("budget_actions.open_more", { count: more })}</li>}
                  {url && (more > 0 || !items.length) && (
                    <li>
                      <Link href={url} target="_blank" className={LINK}>
                        {t("budget_actions.open_all")}
                      </Link>
                    </li>
                  )}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const FinishForm = observer(function FinishForm(props: Props) {
  const { workspaceSlug, budget, reader, onSaved, onClose } = props;
  // states
  const [on, setOn] = useState<string>(reader.today ?? "");
  const [isNothingMore, setIsNothingMore] = useState(false);
  const [note, setNote] = useState("");
  const [resolve, setResolve] = useState<"remove" | "keep" | undefined>();
  const [errors, setErrors] = useState<Partial<Record<"on" | "note" | "remove_bookings", string>>>({});
  const [isSaving, setIsSaving] = useState(false);
  // store hooks
  const { data: userProfile } = useUserProfile();
  // hooks
  const {
    data: check,
    error,
    mutate,
    isValidating,
  } = useSWR<TFinishCheck, TRequestError>(
    `FINISH_BUDGET_${budget.id}_${on}`,
    () => budgetService.finishCheck(workspaceSlug, budget.id, { ...reader, on }),
    { keepPreviousData: true, revalidateOnFocus: true, shouldRetryOnError: false }
  );
  const { t } = useTranslation();
  const formatMoney = useMoney();
  // derived values
  const { currency } = budget;
  const open = check?.open ?? [];
  const isBlocked = open.some(({ blocks }) => blocks);
  const canResolve = open.some(({ can_resolve }) => can_resolve);
  const dayError = errors.on ?? (error?.field === "on" ? error.error : undefined);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const missing = {
      ...(isNothingMore && !note.trim() && { note: t("budget_actions.why_required") }),
      ...(canResolve && !resolve && { remove_bookings: t("budget_actions.resolve.required") }),
    };
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setIsSaving(true);
    try {
      const data = {
        on,
        ...(isNothingMore && { nothing_more: true, note: note.trim() }),
        ...(canResolve && { remove_bookings: resolve === "remove" }),
      };
      onSaved(await budgetService.finishBudget(workspaceSlug, budget.id, data, reader));
      onClose();
      return;
    } catch (finishError) {
      const { field, error: message, open: stillOpen } = finishError as TRequestError & { open?: TOpenThing[] };
      // Something was opened since this list was made
      if (stillOpen && check) void mutate({ ...check, open: stillOpen }, { revalidate: false });
      if (message && (field === "on" || field === "note" || field === "remove_bookings"))
        setErrors({ [field]: message });
      else showTimeError(t("budgets.failed"), finishError, t("client_portal.common.try_again"));
    }
    setIsSaving(false);
  };

  const renderBody = () => {
    // A day that can't be picked says so at its field
    if (error && !check && error.field !== "on") return <PortalLoadError onRetry={() => void mutate()} />;
    if (!check && !error) return <PortalListLoader />;
    return (
      <div className="flex flex-col gap-5">
        <p className="text-body-sm-regular text-secondary">{t("budget_actions.finish_about")}</p>
        {check && <OpenThings things={open} currency={currency} />}
        {canResolve && (
          <ChoiceField
            name="remove_bookings"
            label={t("budget_actions.resolve.label")}
            hint={errors.remove_bookings}
            options={[
              {
                value: "remove",
                label: t("budget_actions.resolve.remove"),
                description: t("budget_actions.resolve.remove_about"),
              },
              { value: "keep", label: t("budget_actions.resolve.keep") },
            ]}
            value={resolve ?? ""}
            onChange={(value) => {
              if (value === "remove" || value === "keep") setResolve(value);
              setErrors({});
            }}
          />
        )}
        <fieldset className="flex min-w-0 flex-col">
          <legend className="mb-1.5 text-body-sm-medium text-primary">{t("budget_actions.day")}</legend>
          <DateSelect
            variant="select-lg"
            className="w-full max-w-none"
            value={parseDay(on)}
            onChange={(date) => {
              if (date) setOn(toPayloadDate(date));
              setErrors({});
            }}
            maxDate={parseDay(reader.today ?? "")}
            weekStartsOn={userProfile?.start_of_the_week}
            placeholder={t("budget_actions.day")}
            icon={<CalendarOutline />}
          />
          {dayError ? (
            <p role="alert" className="mt-1.5 text-caption-md-regular text-danger-primary">
              {dayError}
            </p>
          ) : (
            Number(check?.rest) > 0 && (
              <p className="mt-1.5 text-caption-md-regular text-tertiary">
                {t("budget_actions.rest", { amount: formatMoney(check?.rest ?? 0, currency) })}
              </p>
            )
          )}
        </fieldset>
        {check?.can_stop_invoicing && (
          <div className="flex flex-col gap-3">
            <CheckboxField
              size="lg"
              label={t("budget_actions.nothing_more")}
              description={t("budget_actions.nothing_more_about")}
              checked={isNothingMore}
              onCheckedChange={(isOn) => {
                setIsNothingMore(isOn);
                setErrors({});
              }}
            />
            {isNothingMore && (
              <>
                {check.total_without_more !== undefined && (
                  <p className="text-body-sm-regular text-secondary">
                    {t("budget_actions.nothing_more_total", {
                      amount: formatMoney(check.total_without_more, currency),
                    })}
                  </p>
                )}
                <TextAreaField
                  size="lg"
                  autoResize
                  maxRows={6}
                  required
                  label={t("budget_actions.why")}
                  hint={t("budget_actions.why_hint")}
                  maxLength={2000}
                  value={note}
                  error={errors.note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    setErrors({});
                  }}
                />
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("budget_actions.finish")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>{renderBody()}</DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
        {isBlocked ? (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("budget_actions.check_again")}
            loading={isValidating}
            onClick={() => void mutate()}
          />
        ) : null}
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("budget_actions.finish")}
          loading={isSaving}
          disabled={!check || isBlocked || Boolean(error)}
        />
      </DialogActions>
    </form>
  );
});

/** Ends a budget. It shows what's still open first, and what has to be closed before it can end. */
export function FinishDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <FinishForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
