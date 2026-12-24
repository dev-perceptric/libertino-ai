/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceMissing, TInvoiceProblem, TSendInvoice } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { ReminderDates } from "@/components/reminders/reminder-dates";
import { parseDay, today, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { usePaymentDays } from "@/hooks/use-billing";
import { invoiceService } from "@/hooks/use-invoices";
// local imports
import { MissingList } from "./draft-notes";
import { MOST_ADDRESSES, readEmails } from "./emails";
import { DialogForm, FormDialog } from "./form-dialog";
import { useShowProblem } from "./helper";
import { MoneyOverForm } from "./money-over-form";
import { useOverAgreed } from "./use-over-agreed";

type THow = "email" | "later" | "self";

type TFormProps = {
  workspaceSlug: string;
  invoice: TInvoice;
  /** The page shows it from now on */
  show: (invoice: TInvoice) => void;
  /** It's out, or it goes out by itself later */
  onSent: () => void;
  onClose: () => void;
};

const getTomorrow = (): Date => {
  const day = parseDay(today());
  day.setDate(day.getDate() + 1);
  return day;
};

function SendForm(props: TFormProps) {
  const { workspaceSlug, invoice, show, onSent, onClose } = props;
  const { recipients, currency } = invoice;
  // states
  const [how, setHow] = useState<THow>("email");
  const [contactIds, setContactIds] = useState(() => recipients.map(({ contact_id }) => contact_id));
  const [others, setOthers] = useState("");
  const [message, setMessage] = useState(invoice.email_text);
  const [date, setDate] = useState(invoice.date);
  const [dueDate, setDueDate] = useState(invoice.due_date);
  const [sendOn, setSendOn] = useState<string | null>(null);
  const [errors, setErrors] = useState<
    Partial<Record<"to" | "emails" | "date" | "due_date" | "send_on" | "form", string>>
  >({});
  const [missing, setMissing] = useState<TInvoiceMissing[]>([]);
  const [moneyOver, setMoneyOver] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data: profile } = useUserProfile();
  const days = usePaymentDays(workspaceSlug, invoice.client_id);
  const { ask, dialog } = useOverAgreed();
  const showProblem = useShowProblem();
  const formatMoney = useMoney();
  const formatDay = useDay();
  const { t } = useTranslation();
  // derived values
  const isInvoice = invoice.kind === "invoice";
  // The two drafts of a fix go out together, right away
  const canPlan = isInvoice && !invoice.goes_with;
  const { emails, wrong } = readEmails(others);
  const isSelf = how === "self";
  const count = isSelf ? 0 : contactIds.length + emails.length;
  // What a client reads on a credit note isn't below zero
  const total = formatMoney(invoice.content.total, currency);

  const clear = () => {
    setErrors({});
    setMissing([]);
  };

  const check = () => {
    if (isSelf) return {};
    if (wrong) return { emails: t("invoices.send.wrong_email", { email: wrong }) };
    if (!count) return { emails: t("invoices.send.pick_someone") };
    if (count > MOST_ADDRESSES) return { emails: t("invoices.send.too_many") };
    if (how === "later" && !sendOn) return { send_on: t("invoices.send.pick_day") };
    return {};
  };

  const tell = (sent: TInvoice) => {
    if (sent.state === "scheduled")
      setToast({ type: "success", title: t("invoices.send.planned", { date: formatDay(sent.send_on ?? "") }) });
    else
      setToast({
        type: "success",
        title: invoice.goes_with
          ? t("invoices.send.both")
          : t(isSelf ? "invoices.send.ready" : "invoices.send.sent", { number: sent.number }),
      });
  };

  const send = async (extra: Partial<TSendInvoice> = {}): Promise<void> => {
    const isLater = how === "later";
    try {
      const sent = await invoiceService.send(
        workspaceSlug,
        invoice.id,
        {
          version: invoice.version,
          total: invoice.total,
          how: isSelf ? "self" : "email",
          contact_ids: isSelf ? [] : contactIds,
          emails: isSelf ? [] : emails,
          message: isSelf ? "" : message.trim(),
          date: isLater ? null : date,
          due_date: isInvoice ? dueDate : null,
          send_on: isLater ? sendOn : null,
          ...extra,
        },
        today()
      );
      show(sent);
      tell(sent);
      onSent();
    } catch (error) {
      await handleProblem((error ?? {}) as TInvoiceProblem, extra);
    }
  };

  const handleProblem = async (problem: TInvoiceProblem, extra: Partial<TSendInvoice>): Promise<void> => {
    const { code, field } = problem;
    if (code === "over_agreed" && !extra.is_confirmed) {
      if (await ask(problem, currency)) await send({ ...extra, is_confirmed: true });
      return;
    }
    if (code === "money_over") {
      setMoneyOver(problem.amount ?? "0");
      return;
    }
    if (code === "sent") {
      // Someone else was first, so there's nothing left to send here
      setToast({ type: "info", title: problem.error ?? "" });
      onSent();
      try {
        show(await invoiceService.invoice(workspaceSlug, invoice.id, today()));
      } catch (error) {
        showProblem(error);
      }
      return;
    }
    // Whatever else is wrong is fixed in the window itself
    setMoneyOver(undefined);
    // Hours changed, or someone else was first: the page and this window show how it is now
    if (problem.invoice) show(problem.invoice);
    if (code === "missing") {
      setMissing(problem.missing ?? []);
      return;
    }
    const changed = problem.about === "names" ? "invoices.send.names_changed" : "invoices.send.total_changed";
    const text = code === "changed" ? t(changed) : problem.error;
    const place = field === "contact_ids" ? "emails" : field;
    const isOurs = place === "emails" || place === "date" || place === "due_date" || place === "send_on";
    setErrors({ [isOurs ? place : "form"]: text ?? t("client_portal.common.try_again") });
  };

  const handleSubmit = async (extra: Partial<TSendInvoice> = {}) => {
    const found = check();
    clear();
    setErrors(found);
    if (Object.keys(found).length) return;
    setIsSaving(true);
    await send(extra);
    setIsSaving(false);
  };

  const renderDay = (
    field: "date" | "due_date" | "send_on",
    label: string,
    value: string | null,
    onChange: (day: string | null) => void,
    options: { placeholder: string; minDate?: Date; maxDate?: Date; clearable?: boolean }
  ) => (
    <fieldset data-wrong={errors[field] ? "" : undefined} className="flex min-w-0 flex-col items-start">
      <legend className="mb-1.5 text-body-sm-medium text-primary">{label}</legend>
      <DateSelect
        variant="select-md"
        className="w-full max-w-none"
        value={value ? parseDay(value) : null}
        onChange={(day) => {
          onChange(day ? toPayloadDate(day) : null);
          clear();
        }}
        weekStartsOn={profile?.start_of_the_week}
        icon={<CalendarOutline className="size-4" />}
        {...options}
      />
      {errors[field] && (
        <p role="alert" className="mt-1.5 text-caption-md-regular text-danger-primary">
          {errors[field]}
        </p>
      )}
    </fieldset>
  );

  if (moneyOver !== undefined)
    return (
      <MoneyOverForm
        clientName={invoice.client_name}
        amount={moneyOver}
        currency={currency}
        isSaving={isSaving}
        error={errors.form}
        onSubmit={(money_over) => void handleSubmit({ money_over, is_confirmed: true })}
        onCancel={() => setMoneyOver(undefined)}
      />
    );

  const getSubmitLabel = () => {
    if (isSelf) return t("invoices.send.submit_self");
    if (how === "later") return t("invoices.send.submit_later");
    return count ? t("invoices.send.submit", { count }) : t("invoices.send.action");
  };

  return (
    <>
      <DialogForm
        title={t(isInvoice ? "invoices.send.title" : "invoices.send.title_credit")}
        description={`${invoice.client_name} · ${total}`}
        submitLabel={getSubmitLabel()}
        isSaving={isSaving}
        error={errors.form}
        notice={
          missing.length > 0 && (
            <div role="alert" className="flex flex-col gap-1.5">
              <p className="text-body-xs-medium text-danger-primary">{t("invoices.notes.missing_title")}</p>
              <MissingList workspaceSlug={workspaceSlug} missing={missing} />
            </div>
          )
        }
        onSubmit={() => void handleSubmit()}
        onCancel={onClose}
      >
        <RadioGroupField<THow>
          name="how"
          size="lg"
          density="comfortable"
          label={t("invoices.send.how")}
          value={how}
          onValueChange={(value) => {
            setHow(value);
            clear();
          }}
        >
          <RadioGroupFieldOption value="email" label={t("invoices.send.email")} />
          {canPlan && (
            <RadioGroupFieldOption
              value="later"
              label={t("invoices.send.on_date")}
              description={t("invoices.send.on_date_hint")}
            />
          )}
          <RadioGroupFieldOption
            value="self"
            label={t("invoices.send.self")}
            description={t("invoices.send.self_hint")}
          />
        </RadioGroupField>
        {!isSelf && (
          <>
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="mb-2 text-body-sm-medium text-primary">{t("invoices.send.to")}</legend>
              {recipients.map(({ contact_id, name, email }) => (
                <CheckboxField
                  key={contact_id}
                  size="lg"
                  label={name || email}
                  description={name ? email : undefined}
                  checked={contactIds.includes(contact_id)}
                  onCheckedChange={(checked) => {
                    setContactIds((current) =>
                      checked ? [...current, contact_id] : current.filter((id) => id !== contact_id)
                    );
                    clear();
                  }}
                />
              ))}
              {!recipients.length && (
                <p className="text-body-xs-regular text-tertiary">
                  {t("invoices.send.nobody", { client: invoice.client_name })}
                </p>
              )}
            </fieldset>
            <InputField
              size="lg"
              orientation="vertical"
              name="emails"
              inputMode="email"
              autoComplete="off"
              maxLength={1000}
              label={t("invoices.send.other")}
              hint={t("invoices.send.other_hint")}
              value={others}
              error={errors.emails}
              onChange={(e) => {
                setOthers(e.target.value);
                clear();
              }}
            />
            <TextAreaField
              size="lg"
              name="message"
              autoResize
              rows={3}
              maxRows={8}
              maxLength={2000}
              label={t("invoices.send.message")}
              placeholder={t("invoices.send.message_placeholder")}
              description={isInvoice ? t("invoices.send.message_hint") : undefined}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                clear();
              }}
            />
          </>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {how === "later"
            ? renderDay("send_on", t("invoices.send.when"), sendOn, setSendOn, {
                placeholder: t("invoices.send.pick_day"),
                minDate: getTomorrow(),
              })
            : renderDay(
                "date",
                t(isInvoice ? "invoices.send.date" : "invoices.document.date"),
                date ?? today(),
                setDate,
                {
                  placeholder: t("invoices.send.pick_day"),
                  maxDate: parseDay(today()),
                }
              )}
          {isInvoice &&
            renderDay("due_date", t("invoices.send.due_date"), dueDate, setDueDate, {
              placeholder: t("invoices.edit.after_days", { count: days ?? 0 }),
              minDate: parseDay((how === "later" ? sendOn : date) ?? today()),
              clearable: true,
            })}
        </div>
        {isInvoice && (
          <ReminderDates
            workspaceSlug={workspaceSlug}
            invoice={invoice}
            date={(how === "later" ? sendOn : date) ?? today()}
            dueDate={dueDate}
          />
        )}
      </DialogForm>
      {dialog}
    </>
  );
}

/** Who gets it, what the email says and when it goes out. After this, the invoice can't change anymore. */
export function SendDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <SendForm {...form} />
    </FormDialog>
  );
}
