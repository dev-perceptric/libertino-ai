/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TDealPayload } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDay, useNumbers } from "@/components/budgets/helper";
import { TextCell } from "@/components/budgets/lines/text-cell";
import { ContactDialog } from "@/components/contacts/contact-dialog";
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useContacts } from "@/hooks/use-contacts";
import { useTeam } from "@/hooks/use-team";
// local imports
import { LateText } from "../deal-facts";
import { useDealMoney, useValueTexts } from "../helper";
import type { TDealChanges } from "./use-deal-changes";

const MAX_SOURCE = 80;
const MOST_CHANCE = 100;
/** Nobody has more people at one client that all buy something */
const MOST_CONTACTS = 200;
const NOBODY = "nobody";

function Fact(props: {
  label: string;
  hint?: ReactNode;
  isEditable?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const { label, hint, isEditable, className, children } = props;
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <dt className="text-caption-md-medium text-tertiary">{label}</dt>
      <dd
        className={cn(
          "min-w-0 text-body-sm-regular text-primary",
          // The fields have their own padding, so their text lines up with the label
          isEditable ? "-ms-3" : "flex min-h-10 flex-col justify-center"
        )}
      >
        {children}
      </dd>
      {hint && <dd className="text-caption-md-regular text-tertiary">{hint}</dd>}
    </div>
  );
}

type Props = {
  workspaceSlug: string;
  deal: TDealDetail;
  canChange: boolean;
  changes: TDealChanges;
  onRetainer: () => void;
};

/** What everyone wants to know about a deal. Whoever can change it types right here. */
export const DealFacts = observer(function DealFacts(props: Props) {
  const { workspaceSlug, deal, canChange, changes, onRetainer } = props;
  // states
  const [isAddingContact, setIsAddingContact] = useState(false);
  // store hooks
  const { data: userProfile } = useUserProfile();
  const team = useTeam();
  // hooks
  const { data: contacts, canView: hasContacts } = useContacts(
    workspaceSlug,
    { company: deal.client.id },
    MOST_CONTACTS,
    canChange
  );
  const { read, edit } = useNumbers();
  const formatMoney = useDealMoney();
  const formatDay = useDay();
  const values = useValueTexts();
  const { t } = useTranslation();
  // derived values
  const { main_contact: contact, owner, currency } = deal;
  const isOpen = deal.state === "open";
  const nothing = <span className="text-tertiary">–</span>;
  const valueText = values.full(deal);

  const save = async (data: Partial<TDealPayload>): Promise<"saved" | "failed"> =>
    (await changes.save(data)) ? "saved" : "failed";

  const renderValue = (): ReactNode => {
    const isRetainer = deal.kind === "retainer";
    const canType = canChange && isOpen && deal.value_comes_from !== "services" && !isRetainer;
    const label = t("deals.fields.value");
    if (canType)
      return (
        <Fact label={label} isEditable className="col-span-2">
          <TextCell
            label={label}
            shown={valueText}
            typed={edit(deal.rough_value ?? "")}
            placeholder={t("deals.value.add")}
            isStrong
            check={(text) => (text && read(text) === undefined ? t("budgets.line.invalid_number") : undefined)}
            onSave={(text) => save({ rough_value: text ? (read(text) ?? null) : null })}
          />
        </Fact>
      );
    const replaced = deal.value_comes_from === "services" && deal.rough_value;
    // Once it's won, the services are on the budget
    const comesFrom = deal.value_comes_from === "services" && deal.state !== "won" && t("deals.value.from_services");
    return (
      <Fact
        label={label}
        className="col-span-2"
        hint={comesFrom && replaced ? t("deals.value.replaces", { value: formatMoney(replaced, currency) }) : comesFrom}
      >
        <span className="flex flex-wrap items-center gap-x-3">
          <span className="text-body-sm-semibold tabular-nums">{valueText || nothing}</span>
          {isRetainer && canChange && isOpen && (
            <Button variant="ghost" size="sm" stretch="auto" label={t("deals.retainer.change")} onClick={onRetainer} />
          )}
        </span>
      </Fact>
    );
  };

  const renderChance = (): ReactNode => {
    const label = t("deals.fields.chance");
    const shown = t("deals.chance.of", { chance: deal.chance });
    if (!isOpen) return null;
    return (
      <Fact
        label={label}
        isEditable={canChange}
        hint={t(deal.has_own_chance ? "deals.chance.own" : "deals.chance.from_stage")}
      >
        {canChange ? (
          <TextCell
            label={label}
            shown={shown}
            typed={String(deal.chance)}
            placeholder={t("deals.chance.from_stage")}
            check={(text) => {
              const chance = Number(text);
              const isFine = Number.isInteger(chance) && chance >= 0 && chance <= MOST_CHANCE;
              return isFine ? undefined : t("deals.chance.invalid");
            }}
            // Empty: back to the one of the stage
            onSave={(text) => save({ chance: text ? Number(text) : null })}
          />
        ) : (
          shown
        )}
      </Fact>
    );
  };

  const renderClose = (): ReactNode => {
    if (!isOpen) return null;
    const day = deal.expected_close;
    return (
      <Fact
        label={t("deals.fields.expected_close")}
        hint={deal.is_late && <LateText isLate>{t("deals.fields.day_passed")}</LateText>}
      >
        {canChange ? (
          <span className="-ms-2">
            <DateSelect
              variant="select-ghost-md"
              value={day ? parseDay(day) : null}
              onChange={(date) => void changes.save({ expected_close: date ? toPayloadDate(date) : null })}
              placeholder={t("deals.fields.add_date")}
              icon={<CalendarOutline />}
              clearable
              weekStartsOn={userProfile?.start_of_the_week}
            />
          </span>
        ) : (
          <span>{day ? formatDay(day) : nothing}</span>
        )}
      </Fact>
    );
  };

  const renderContact = (): ReactNode => {
    const label = t("deals.fields.main_contact");
    const known = contacts?.results ?? [];
    // Someone who's gone from the client in the meantime still shows
    const people = contact && !known.some(({ id }) => id === contact.id) ? [contact, ...known] : known;
    if (!canChange || !hasContacts)
      return <Fact label={label}>{contact ? contact.name || contact.email : nothing}</Fact>;
    if (!people.length)
      return (
        <Fact label={label}>
          <span className="-ms-2">
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t("contacts.add")}
              onClick={() => setIsAddingContact(true)}
            />
          </span>
        </Fact>
      );
    return (
      <Fact label={label} hint={contact?.name ? contact.email : undefined}>
        <span className="-ms-2">
          <SelectField
            variant="ghost"
            size="md"
            width="fit"
            aria-label={label}
            options={[
              { value: NOBODY, label: t("deals.fields.nobody") },
              ...people.map(({ id, name, email }) => ({ value: id, label: name || email })),
            ]}
            value={contact?.id ?? NOBODY}
            onValueChange={(id) => {
              if (id && id !== (contact?.id ?? NOBODY))
                void changes.save({ main_contact_id: id === NOBODY ? null : id });
            }}
          />
        </span>
      </Fact>
    );
  };

  const renderOwner = (): ReactNode => {
    const label = t("deals.fields.owner");
    const hint = owner?.has_left ? t("deals.fields.owner_left") : undefined;
    if (!canChange || !deal.can_set_owner)
      return (
        <Fact label={label} hint={hint}>
          {owner?.name ?? nothing}
        </Fact>
      );
    const isListed = !owner || team.some(({ id }) => id === owner.id);
    return (
      <Fact label={label} hint={hint}>
        <span className="-ms-2">
          <SelectField
            variant="ghost"
            size="md"
            width="fit"
            aria-label={label}
            placeholder={t("deals.fields.nobody")}
            options={[...(isListed ? [] : [owner]), ...team].map(({ id, name }) => ({ value: id, label: name }))}
            value={owner?.id ?? null}
            onValueChange={(id) => {
              if (id && id !== owner?.id) void changes.save({ owner_id: id });
            }}
          />
        </span>
      </Fact>
    );
  };

  const renderSource = (): ReactNode => {
    const label = t("deals.fields.source");
    return (
      <Fact label={label} isEditable={canChange}>
        {canChange ? (
          <TextCell
            label={label}
            shown={deal.source}
            typed={deal.source}
            placeholder={t("deals.fields.source_placeholder")}
            maxLength={MAX_SOURCE}
            onSave={(source) => save({ source })}
          />
        ) : (
          deal.source || nothing
        )}
      </Fact>
    );
  };

  return (
    <>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
        {renderValue()}
        {renderChance()}
        {renderClose()}
        {renderContact()}
        {renderOwner()}
        {renderSource()}
      </dl>
      <ContactDialog
        workspaceSlug={workspaceSlug}
        companyId={deal.client.id}
        isOpen={isAddingContact}
        onSaved={(added) => void changes.save({ main_contact_id: added.id })}
        onClose={() => setIsAddingContact(false)}
      />
    </>
  );
});
