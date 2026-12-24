/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TPriceUnit } from "./budget";

export type TProposalState =
  | "draft"
  | "sent"
  | "accepted"
  | "declined"
  | "changes"
  /** The deal was won or lost without an answer. */
  | "closed"
  /** A newer version went out. */
  | "replaced"
  /** Sent, and past its last day */
  | "expired";

/** What a client can say to it. */
export type TProposalReply = "accepted" | "declined" | "changes";

export type TProposalPartId = "intro" | "included" | "price" | "dates" | "terms";

/** Clients see every line, a total for each section, or one total. */
export type TProposalPriceShows = "lines" | "sections" | "total";

export type TProposalPart = { id: TProposalPartId; title: string; html: string; is_hidden: boolean };

/** One version in a list. Amounts for the team are without tax. */
export type TProposalRow = {
  id: string;
  version: number;
  number: string;
  title: string;
  state: TProposalState;
  /** Empty when nothing has a price yet */
  total: string | null;
  currency: string;
  per: "month" | null;
  sent_at: string | null;
  first_opened_at: string | null;
  valid_until: string | null;
  answered_at: string | null;
  answered_by: string;
};

export type TClientProposalRow = TProposalRow & { deal_id: string; deal_name: string };

export type TDealProposals = { can_edit: boolean; has_draft: boolean; versions: TProposalRow[] };

export type TProposalMissingCode =
  | "title"
  | "price"
  | "line_price"
  /** The parts of a payment plan don't add up to the price of the line */
  | "plan"
  | "contact"
  | "approver"
  | "deal_closed"
  | "client_archived";

/** Something to fix before it can go out. `names` are the lines it's about. */
export type TProposalMissing = { code: TProposalMissingCode; names: string[] };

export type TProposalContact = { id: string; name: string; email: string; can_approve: boolean; is_main: boolean };

export type TProposalRecipient = {
  id: string;
  contact_id: string;
  name: string;
  email: string;
  added_at: string;
  /** Empty until the email is out */
  emailed_at: string | null;
};

/** What a client said, with the facts that go on the signed copy. */
export type TProposalAnswer = {
  answer: TProposalReply;
  name: string;
  email: string;
  note: string;
  answered_at: string;
  ip_address: string;
  browser: string;
  /** Of the PDF that was sent */
  fingerprint: string;
  /** Who on the team wrote down a yes from a call or an email */
  recorded_by: string | null;
  file: { id: string; name: string; size: number } | null;
  has_signed_copy: boolean;
  /** The deal had changed since it was sent, and the yes put it back */
  prices_back: boolean;
};

/** One version of a proposal, as the team sees it. */
export type TProposal = {
  id: string;
  deal_id: string;
  version: number;
  number: string;
  title: string;
  state: TProposalState;
  /** The language the client reads it in */
  language: string;
  message: string;
  /** Days, like 2027-01-04 */
  starts_on: string | null;
  ends_on: string | null;
  valid_until: string | null;
  /** Goes along with a change, so nobody overwrites what someone else did */
  revision: number;
  can_edit: boolean;
  /** Always all five, in the order the client reads them */
  parts: TProposalPart[];
  price_shows: TProposalPriceShows;
  shows_hours: boolean;
  shows_not_billed: boolean;
  total: string | null;
  currency: string;
  per: "month" | null;
  /** What the deal is worth now. For drafts and sent ones */
  deal_total: string | null;
  /** The deal isn't worth what the client was sent. */
  has_changed: boolean;
  missing: TProposalMissing[];
  contacts: TProposalContact[];
  recipients: TProposalRecipient[];
  sent_at: string | null;
  sent_by: string;
  first_opened_at: string | null;
  can_remind_from: string | null;
  /** Only for people who can change it */
  link: { url: string; is_on: boolean } | null;
  answer: TProposalAnswer | null;
  page: TProposalPage;
};

export type TProposalPayload = Pick<
  TProposal,
  | "title"
  | "parts"
  | "price_shows"
  | "shows_hours"
  | "shows_not_billed"
  | "language"
  | "message"
  | "starts_on"
  | "ends_on"
  | "valid_until"
>;

export type TProposalSendPayload = {
  revision: number;
  contact_ids: string[];
  message: string;
  valid_until: string;
};

export type TRecordYesPayload = { contact_id: string; note: string; file_id: string | null; tells_client: boolean };

export type TProposalProblemCode =
  | "changed"
  | "has_draft"
  | "sent"
  | "answered"
  | "newer"
  | "ended"
  | "closed"
  | "code_needed"
  | "not_sent_to_you"
  | "cannot_approve"
  | "too_many";

/** Why something wasn't saved or sent. `error` is written for the reader. */
export type TProposalProblem = {
  error?: string;
  field?: string;
  code?: TProposalProblemCode;
  missing?: TProposalMissing[];
  status?: number;
};

/** Winning a deal by hand while the client hasn't answered yet. */
export type TProposalOpen = {
  error: string;
  code: "proposal_open";
  proposal: { id: string; number: string; version: number; title: string };
};

// What a client gets. Amounts are with tax, and nothing in here is about costs or the team.

export type TProposalLine = {
  name: string;
  /** How firm the amount is. `hours`: an estimate, billed by the hours worked */
  basis: "fixed" | "hours" | "up_to" | "estimate" | "included";
  /** Only when the agency shows hours. No `quantity` means hours as they come */
  detail: { quantity: string | null; unit: TPriceUnit; price: string; discount: string } | null;
  total: string | null;
};

export type TProposalSums = { subtotal: string; tax: string | null; total: string };

/** One payment. Without a day or a milestone, `text` says it all. */
export type TProposalPlanPart = {
  /** Only when the client sees every line */
  line?: string;
  text: string;
  /** Without tax */
  amount: string;
  /** A day, like 2027-01-04 */
  on: string | null;
  /** The name of a milestone the client can see */
  milestone: string | null;
};

export type TProposalPrice = {
  shows: TProposalPriceShows;
  currency: string;
  /** Of a retainer the amounts are for one month. */
  per: "month" | null;
  months: number | null;
  /** Not with one total. Without `lines` it only shows the sections */
  sections?: { name: string; total: string | null; lines?: TProposalLine[] }[];
  /** Prices for hours that aren't in the total */
  open_hours: { name?: string; unit: TPriceUnit; price: string; is_extra: boolean }[];
  subtotal: string | null;
  tax: { name: string; percent: string; note: string; amount: string } | null;
  total: string | null;
  /** A retainer with an end, for all its months */
  in_all: TProposalSums | null;
  /** What's paid when. Only when there's a payment plan */
  plan?: TProposalPlanPart[];
};

type TPagePartBase = { /** Empty: the standard heading */ title: string; html: string };

export type TProposalPagePart =
  | (TPagePartBase & { id: "intro" | "terms" })
  | (TPagePartBase & {
      id: "included";
      sections: { name: string; text: string; lines: { name: string; text: string }[] }[];
    })
  | (TPagePartBase & { id: "price"; price: TProposalPrice })
  | (TPagePartBase & { id: "dates"; starts_on: string | null; ends_on: string | null; months: number | null });

/** A proposal as the client reads it. */
export type TProposalPage = {
  id: string;
  number: string;
  version: number;
  title: string;
  language: string;
  valid_until: string | null;
  client_name: string;
  sent_by: string;
  parts: TProposalPagePart[];
  has_terms: boolean;
  /** Their link was for an earlier version. */
  is_newer_than_link: boolean;
  state: TProposalState;
  sent_at: string | null;
  style: { name: string; logo: string; accent_color: string; font: string; footer: string };
  /** Whoever is signed in. Only about the person: the state decides if it can still be answered. */
  you: { name: string; can_answer: boolean; why_not: "not_sent_to_you" | "cannot_approve" | "preview" | "" } | null;
  answer: { answer: TProposalReply; name: string; answered_at: string; note?: string } | null;
};

export type TProposalReplyPayload = {
  version: number;
  answer: TProposalReply;
  name?: string;
  signature?: string;
  agreed?: boolean;
  note?: string;
  email?: string;
  code?: string;
};

export type TPortalProposalRow = Pick<
  TProposalRow,
  | "id"
  | "title"
  | "number"
  | "version"
  | "state"
  | "total"
  | "currency"
  | "per"
  | "sent_at"
  | "valid_until"
  | "answered_at"
> & { client_name: string; can_answer: boolean; owner_name: string };
