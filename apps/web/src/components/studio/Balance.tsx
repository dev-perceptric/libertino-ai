'use client';
import { CREDIT_AMOUNTS, CREDITS_PER_DOLLAR, type CreditAmount, type StudioInfo } from '@libertino/contracts';
import { useState } from 'react';
import { PAYMENT_FAILED } from '@/lib/billingClient';
import { buyCredits, type PayWay } from '@/lib/studioClient';

type Props = { studio: StudioInfo | null; withToken: <T>(run: (token: string) => Promise<T>) => Promise<T | null> };

const count = (n: number) => n.toLocaleString('en-US');

export function Balance({ studio, withToken }: Props) {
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
    <section className="studio-balance" aria-labelledby="balance">
      <h1 id="balance">Your credits</h1>
      <p className="studio-credits"><b>{studio ? count(studio.credits) : '…'}</b> credits</p>
      <p>One credit is one cent, and your credits don’t expire. You’ll see the price of everything before it’s made.</p>
      {canPay ? (
        <>
          <fieldset className="studio-amounts">
            <legend>Add credits</legend>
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
      ) : studio ? <p className="studio-soon">You’ll be able to add credits here soon.</p> : null}
      {problem ? <p className="error" role="alert">{problem}</p> : null}
    </section>
  );
}
