'use client';
import { PLAN_LIMITS, PRO_PRICE_CENTS, type BillingInfo, type BillingPeriod } from '@libertino/contracts';
import { useEffect, useRef, useState } from 'react';
import { formatDay, openPayment, PAYMENT_FAILED, type PaymentKind } from '@/lib/billingClient';
import { Pixel } from './Pixel';

const CENTS_PER_DOLLAR = 100;
const dollars = (period: BillingPeriod) => `$${PRO_PRICE_CENTS[period] / CENTS_PER_DOLLAR}`;

const PERIODS: { id: BillingPeriod; label: string; price: string; note: string }[] = [
  { id: 'month', label: 'Monthly', price: `${dollars('month')} a month`, note: 'Cancel any time' },
  { id: 'year', label: 'Yearly', price: `${dollars('year')} a year`, note: '2 months free' },
];

const PERKS = [
  'Every model, including the deepest thinkers',
  `${PLAN_LIMITS.pro.messagesPerDay} messages a day instead of ${PLAN_LIMITS.free.messagesPerDay}`,
  'Longer replies, and longer memory in each chat',
  'The same privacy: your chats stay on your device',
];

type Props = {
  billing: BillingInfo | null;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  startOn?: BillingPeriod;
};

// What a Pro member sees about their plan.
const planLine = (billing: BillingInfo): string => {
  const day = billing.periodEnd ? formatDay(billing.periodEnd) : null;
  if (!day) return 'Pro is on for your account.';
  if (billing.source === 'nowpayments') return `Paid until ${day}. Crypto payments don't renew.`;
  if (billing.source === 'stripe' && billing.renews) return `Renews on ${day}.`;
  return `Pro ends on ${day}. It won't renew.`;
};

function PeriodPicker({ period, onPeriod }: { period: BillingPeriod; onPeriod: (p: BillingPeriod) => void }) {
  return (
    <div className="period-picker" role="radiogroup" aria-label="Billing period">
      {PERIODS.map((p) => (
        <button key={p.id} type="button" role="radio" aria-checked={period === p.id} className="period-option" onClick={() => onPeriod(p.id)}>
          <span className="period-label">{p.label}</span>
          <span className="period-price">{p.price}</span>
          <span className="period-note">{p.note}</span>
        </button>
      ))}
    </div>
  );
}

export function ProDialog({ billing, getToken, onClose, startOn = 'month' }: Props) {
  const closeBtn = useRef<HTMLButtonElement>(null);
  const [period, setPeriod] = useState<BillingPeriod>(startOn);
  const [opening, setOpening] = useState<PaymentKind | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pay = async (kind: PaymentKind) => {
    setOpening(kind);
    setProblem(null);
    try {
      const token = await getToken();
      if (!token) throw new Error(PAYMENT_FAILED);
      location.assign(await openPayment(kind, period, token));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : PAYMENT_FAILED);
      setOpening(null);
    }
  };

  const isPro = billing?.plan === 'pro';
  const card = Boolean(billing?.card);
  const crypto = Boolean(billing?.crypto);
  const canManage = isPro && billing?.source === 'stripe' && card;
  // Crypto members top up with another crypto payment; card members manage the plan at Stripe.
  const canBuy = isPro ? billing?.source === 'nowpayments' && crypto : card || crypto;

  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog pro-dialog" role="dialog" aria-modal="true" aria-labelledby="pro-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="pro-title">{isPro ? 'You have Pro' : 'Libertino Pro'}</h2>
        {isPro && billing ? <p>{planLine(billing)}</p> : (
          <ul className="pro-list">
            {PERKS.map((perk) => <li key={perk}><Pixel name="check" />{perk}</li>)}
          </ul>
        )}
        {canBuy ? (
          <>
            {isPro ? <p>Add more time with another crypto payment.</p> : null}
            <PeriodPicker period={period} onPeriod={setPeriod} />
            <div className="pay-buttons">
              {card && !isPro ? (
                <button type="button" className="btn btn-dark" disabled={opening !== null} onClick={() => void pay('card')}>
                  {opening === 'card' ? 'Opening…' : 'Pay with card'}
                </button>
              ) : null}
              {crypto ? (
                <button type="button" className={isPro ? 'btn btn-dark' : 'btn btn-line'} disabled={opening !== null} onClick={() => void pay('crypto')}>
                  {opening === 'crypto' ? 'Opening…' : 'Pay with crypto'}
                </button>
              ) : null}
            </div>
            {crypto ? <p className="pay-note">Crypto pays for one month or one year up front and doesn&apos;t renew.</p> : null}
          </>
        ) : null}
        {canManage ? (
          <button type="button" className="btn btn-dark" disabled={opening !== null} onClick={() => void pay('manage')}>
            {opening === 'manage' ? 'Opening…' : 'Manage subscription'}
          </button>
        ) : null}
        {!isPro && !canBuy ? <p>Pro opens soon. You&apos;ll be able to upgrade from this menu.</p> : null}
        {problem ? <p className="error" role="alert">{problem}</p> : null}
        <button ref={closeBtn} type="button" className="btn btn-plain" onClick={onClose}>
          {isPro ? 'Done' : 'Not now'}
        </button>
      </div>
    </div>
  );
}
