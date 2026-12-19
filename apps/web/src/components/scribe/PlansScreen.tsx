'use client';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Check,
  CircleDollarSign,
  CreditCard,
  FileText,
  Gift,
  Info,
  LayoutTemplate,
  Mail,
  Mic,
  Minus,
  Receipt,
  Sparkles,
  Users,
  type LucideIcon,
} from 'lucide-react';
import {
  MAX_TEAM_SEATS,
  MIN_TEAM_SEATS,
  SCRIBE_FREE_NOTES_PER_MONTH,
  SCRIBE_PRICE_CENTS,
  SCRIBE_TRIAL_DAYS,
  type BillingPeriod,
  type PaidScribePlan,
  type ScribeBilling,
} from '@libertino/contracts';
import { ScribeApiError, getBilling, openBillingPortal, startCheckout } from '@/lib/scribeApi';
import { clearPickedPlan } from '@/lib/scribeAuth';
import { AppShell, PageBody, ShellLoading } from './AppShell';
import { Badge, Th } from './ui';
import { useScribeUser } from './useScribeUser';

const CENTS_PER_DOLLAR = 100;
const MONTHS_PER_YEAR = 12;

const dollars = (cents: number) => `$${(cents / CENTS_PER_DOLLAR).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

// The price shown big on a card: per month, even when billed yearly.
const monthly = (plan: PaidScribePlan, period: BillingPeriod) =>
  period === 'month' ? SCRIBE_PRICE_CENTS[plan].month : Math.round(SCRIBE_PRICE_CENTS[plan].year / MONTHS_PER_YEAR);

const ERRORS: Partial<Record<ScribeApiError['code'], string>> = {
  billing_unavailable: "Paid plans aren't open yet. You can keep using Free.",
  already_subscribed: 'You already have a paid plan. Use "Manage billing" to change it.',
  network: "Couldn't reach Libertino. Check your connection and try again.",
};
const errorText = (error: unknown) =>
  (error instanceof ScribeApiError && ERRORS[error.code]) || "Couldn't open checkout. Try again in a minute.";

const clampSeats = (value: number) => Math.min(MAX_TEAM_SEATS, Math.max(MIN_TEAM_SEATS, Math.round(value) || MIN_TEAM_SEATS));

const useBilling = (ready: boolean) => {
  const [billing, setBilling] = useState<ScribeBilling | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const load = async () => {
      try {
        const info = await getBilling();
        if (!cancelled) setBilling(info);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [ready]);
  return { billing, failed };
};

export function PlansScreen() {
  const { user } = useScribeUser({ needsOnboarding: true });
  const { billing, failed } = useBilling(Boolean(user));
  const picked = useSearchParams().get('plan');
  const [period, setPeriod] = useState<BillingPeriod>('year');
  const [seats, setSeats] = useState(MIN_TEAM_SEATS);
  const [busy, setBusy] = useState<PaidScribePlan | 'portal' | null>(null);
  const [error, setError] = useState('');

  // The plan picked on the homepage has done its job once this page opens.
  useEffect(() => clearPickedPlan(), []);

  if (!user || (!billing && !failed)) return <ShellLoading />;

  const owner = billing?.role === 'owner';
  const open = Boolean(billing?.card);
  const trial = Boolean(billing?.trialOpen);
  const current = billing?.plan ?? 'free';

  const go = async (action: PaidScribePlan | 'portal') => {
    setError('');
    setBusy(action);
    try {
      const url = action === 'portal' ? await openBillingPortal() : await startCheckout({ plan: action, period, ...(action === 'team' ? { seats } : {}) });
      window.location.assign(url);
    } catch (caught) {
      setError(errorText(caught));
      setBusy(null);
    }
  };

  const yearly = period === 'year';
  const billedLine = (plan: PaidScribePlan, count = 1) =>
    yearly ? `Billed ${dollars(SCRIBE_PRICE_CENTS[plan].year * count)} a year` : `Billed ${dollars(SCRIBE_PRICE_CENTS[plan].month * count)} a month`;

  const paidButton = (plan: PaidScribePlan, label: string) => {
    if (owner) {
      return (
        <button className="sc-btn wide" type="button" onClick={() => go('portal')} disabled={busy !== null}>
          <CreditCard aria-hidden="true" />
          {busy === 'portal' ? 'Opening' : 'Manage billing'}
        </button>
      );
    }
    return (
      <button className={`sc-btn wide${plan === 'pro' ? ' act' : ''}`} type="button" onClick={() => go(plan)} disabled={!open || busy !== null}>
        {busy === plan ? 'Opening checkout' : label}
      </button>
    );
  };

  const col = (plan: 'free' | PaidScribePlan) => (picked === plan ? 'picked' : undefined);
  const yes = (
    <span className="sc-yes">
      <Check aria-label="Included" />
    </span>
  );
  const no = (
    <span className="sc-no">
      <Minus aria-label="Not included" />
    </span>
  );
  const ROWS: { icon: LucideIcon; label: string; cells: [ReactNode, ReactNode, ReactNode] }[] = [
    { icon: FileText, label: 'Notes', cells: [`${SCRIBE_FREE_NOTES_PER_MONTH} a month`, 'Unlimited', 'Unlimited'] },
    { icon: Mic, label: 'Record or paste visits', cells: [yes, yes, yes] },
    { icon: LayoutTemplate, label: 'Templates and ICD-10 codes', cells: [yes, yes, yes] },
    { icon: Mail, label: 'Letters and PDF forms', cells: [yes, yes, yes] },
    { icon: Users, label: 'People', cells: ['Just you', 'Just you', 'Your practice, added by email'] },
    { icon: Receipt, label: 'Billing', cells: ['No card needed', billedLine('pro'), `${billedLine('team', seats)} for ${seats} seats`] },
    { icon: Gift, label: 'Free trial', cells: [no, trial ? `First ${SCRIBE_TRIAL_DAYS} days free` : no, no] },
  ];
  const yourPlan = (plan: 'free' | PaidScribePlan) => {
    if (current !== plan) return null;
    return <Badge tone="teal">{plan === 'team' && !owner ? 'You have a seat' : 'Your plan'}</Badge>;
  };

  const actions = (
    <div className="sc-seg" role="radiogroup" aria-label="Billing period">
      <button type="button" role="radio" aria-checked={!yearly} className={yearly ? '' : 'on'} onClick={() => setPeriod('month')}>
        Monthly
      </button>
      <button type="button" role="radio" aria-checked={yearly} className={yearly ? 'on' : ''} onClick={() => setPeriod('year')}>
        Yearly <span>save 20%</span>
      </button>
    </div>
  );

  return (
    <AppShell user={user} title="Plan" icon={CreditCard} actions={actions} billing={billing}>
      <PageBody>
        {failed ? <p className="sc-error">Couldn&apos;t load your plan. Reload the page to try again.</p> : null}
        {billing && !open ? (
          <p className="sc-info">
            <Info aria-hidden="true" />
            Paid plans aren&apos;t open yet. You can keep using Free, and upgrade here once they open.
          </p>
        ) : null}
        {error ? (
          <p className="sc-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="sc-table-wrap">
          <table className="sc-table sc-plan-table">
            <thead>
              <tr>
                <Th icon={Sparkles}>Pick your plan</Th>
                <th scope="col" id="plan-free" className={col('free')}>
                  <span className="sc-plan-name">Free {yourPlan('free')}</span>
                </th>
                <th scope="col" id="plan-pro" className={col('pro')}>
                  <span className="sc-plan-name">Pro {yourPlan('pro')}</span>
                </th>
                <th scope="col" id="plan-team" className={col('team')}>
                  <span className="sc-plan-name">Team {yourPlan('team')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">
                  <span className="sc-th">
                    <CircleDollarSign aria-hidden="true" />
                    Price
                  </span>
                </th>
                <td className={col('free')}>
                  <p className="sc-price">
                    $0<span>/mo</span>
                  </p>
                </td>
                <td className={col('pro')}>
                  <p className="sc-price">
                    {dollars(monthly('pro', period))}
                    <span>/mo</span>
                  </p>
                </td>
                <td className={col('team')}>
                  <p className="sc-price">
                    {dollars(monthly('team', period))}
                    <span>/seat/mo</span>
                  </p>
                </td>
              </tr>
              {ROWS.map((row) => (
                <tr key={row.label}>
                  <th scope="row">
                    <span className="sc-th">
                      <row.icon aria-hidden="true" />
                      {row.label}
                    </span>
                  </th>
                  <td className={col('free')}>{row.cells[0]}</td>
                  <td className={col('pro')}>{row.cells[1]}</td>
                  <td className={col('team')}>{row.cells[2]}</td>
                </tr>
              ))}
              <tr>
                <th scope="row" />
                <td className={col('free')} />
                <td className={col('pro')}>
                  {paidButton('pro', trial ? `Start ${SCRIBE_TRIAL_DAYS} free days` : 'Get Pro')}
                  {trial && !owner ? <p className="sc-fine">Add a card, pay nothing for {SCRIBE_TRIAL_DAYS} days. Cancel before then and you&apos;re never charged.</p> : null}
                </td>
                <td className={col('team')}>
                  {paidButton('team', 'Get Team')}
                  {owner ? null : (
                    <label className="sc-seats">
                      Seats
                      <input
                        type="number"
                        min={MIN_TEAM_SEATS}
                        max={MAX_TEAM_SEATS}
                        value={seats}
                        onChange={(event) => setSeats(clampSeats(Number(event.target.value)))}
                      />
                    </label>
                  )}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className="sc-fine">
          Prices in US dollars. Payments go through Stripe, and Libertino never sees your card. Libertino is in preview: paid plans don&apos;t
          include a HIPAA business associate agreement yet.
        </p>
      </PageBody>
    </AppShell>
  );
}
