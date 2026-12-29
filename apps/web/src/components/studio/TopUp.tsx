'use client';
import { CREDIT_AMOUNTS, CREDITS_PER_DOLLAR, type CreditAmount, type StudioInfo } from '@libertino/contracts';
import { useState } from 'react';
import type { WithToken } from '@/hooks/studioContext';
import { PAYMENT_FAILED } from '@/lib/billingClient';
import { count } from '@/lib/numbers';
import { buyCredits, type PayWay } from '@/lib/studioClient';

type Props = { studio: StudioInfo | null; withToken: WithToken };

export function TopUp({ studio, withToken }: Props) {
  const [dollars, setDollars] = useState<CreditAmount>(CREDIT_AMOUNTS[0]);
  const [opening, setOpening] = useState<PayWay | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const pay = async (way: PayWay) => {
    setOpening(way);
    setProblem(null);
    try {
      const url = await withToken((t) => buyCredits(dollars, way, t));
      if (!url) throw new Error(PAYMENT_FAILED);
      location.assign(url);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : PAYMENT_FAILED);
      setOpening(null);
    }
  };
  const canPay = studio?.open && (studio.card || studio.crypto);

  return (
    <section className="card" aria-labelledby="add-credits">
      <h2 id="add-credits">Add credits</h2>
      {canPay ? (
        <>
          <fieldset className="studio-amounts">
            <legend className="sr-only">Amount</legend>
            {CREDIT_AMOUNTS.map((amount) => (
              <label key={amount}>
                <input type="radio" name="amount" checked={amount === dollars} onChange={() => setDollars(amount)} />
                <span><b>${amount}</b>{count(amount * CREDITS_PER_DOLLAR)} credits</span>
              </label>
            ))}
          </fieldset>
          <div className="studio-pay">
            {studio.card ? <button type="button" className="btn btn-dark" disabled={opening !== null} onClick={() => void pay('card')}>{opening === 'card' ? 'Opening…' : 'Pay with card'}</button> : null}
            {studio.crypto ? <button type="button" className="btn btn-line" disabled={opening !== null} onClick={() => void pay('crypto')}>{opening === 'crypto' ? 'Opening…' : 'Pay with crypto'}</button> : null}
          </div>
        </>
      ) : studio ? <p>You’ll be able to add credits here soon.</p> : null}
      {problem ? <p className="error" role="alert">{problem}</p> : null}
      <p className="studio-note">You pay once and nothing renews. Your credits don’t{'\u00a0'}expire.</p>
    </section>
  );
}
