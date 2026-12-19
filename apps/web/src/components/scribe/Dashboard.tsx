'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CalendarDays, CircleDot, FileText, Hash, Info, LayoutTemplate, ListChecks, Mail, Mic, Search, Timer } from 'lucide-react';
import { NOTE_STYLES, type ScribeBilling, type ScribeUsage } from '@libertino/contracts';
import { getBilling, getUsage } from '@/lib/scribeApi';
import { openVisitVault, type VisitSummary } from '@/lib/visitVault';
import { AppShell, PageBody, ShellLoading } from './AppShell';
import { useScribeUser } from './useScribeUser';
import { Badge, Empty, Th } from './ui';

const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const minutes = (ms: number) => Math.max(1, Math.round(ms / SECOND_MS / SECONDS_PER_MINUTE));

// Right after checkout, Stripe's message that turns the plan on can take a few seconds to arrive.
const PLAN_CHECKS = 6;
const PLAN_CHECK_MS = 2000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Asks for the plan until it is a paid one, or the checks run out.
const billingAfterCheckout = async (checksLeft: number, cancelled: () => boolean): Promise<ScribeBilling> => {
  const info = await getBilling();
  if (info.plan !== 'free' || checksLeft <= 1 || cancelled()) return info;
  await wait(PLAN_CHECK_MS);
  return billingAfterCheckout(checksLeft - 1, cancelled);
};

const listVisits = async () => (await openVisitVault()).list();

const usageOrNull = async () => {
  try {
    return await getUsage();
  } catch {
    return null;
  }
};

// Visits saved in this browser, newest first, this month's note count and the plan.
const useDashboardData = (ready: boolean, justPaid: boolean) => {
  const [visits, setVisits] = useState<VisitSummary[] | null>(null);
  const [usage, setUsage] = useState<ScribeUsage | null>(null);
  const [billing, setBilling] = useState<ScribeBilling | null>(null);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const load = async () => {
      const [list, info] = await Promise.allSettled([listVisits(), billingAfterCheckout(justPaid ? PLAN_CHECKS : 1, () => cancelled)]);
      const count = await usageOrNull();
      if (cancelled) return;
      setVisits(list.status === 'fulfilled' ? list.value : []);
      setBilling(info.status === 'fulfilled' ? info.value : null);
      setUsage(count);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [ready, justPaid]);
  return { visits, usage, billing };
};

const formatName = (visit: VisitSummary) => visit.templateName ?? NOTE_STYLES.find((style) => style.id === visit.noteStyle)?.name ?? 'SOAP';

const when = (at: number) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function VisitsTable({ visits }: { visits: VisitSummary[] }) {
  const router = useRouter();
  return (
    <div className="sc-table-wrap">
      <table className="sc-table sc-visits">
        <thead>
          <tr>
            <Th icon={FileText}>Visit</Th>
            <Th icon={CalendarDays}>Date</Th>
            <Th icon={Timer} className="num">
              Length
            </Th>
            <Th icon={LayoutTemplate}>Note format</Th>
            <Th icon={Hash} className="num">
              Codes
            </Th>
            <Th icon={Mail} className="num">
              Letters
            </Th>
            <Th icon={CircleDot}>Status</Th>
          </tr>
        </thead>
        <tbody>
          {visits.map((visit) => {
            const href = `/scribe/visit?id=${visit.id}`;
            return (
              <tr key={visit.id} className="sc-row-link" onClick={() => router.push(href)}>
                <td>
                  <Link className="sc-name" href={href} onClick={(event) => event.stopPropagation()}>
                    <span className="sc-kind-icon" aria-hidden="true">
                      <Mic />
                    </span>
                    {visit.title}
                  </Link>
                </td>
                <td className="muted">{when(visit.createdAt)}</td>
                <td className="num muted">{visit.durationMs ? `${minutes(visit.durationMs)} min` : ''}</td>
                <td>
                  <Badge tone="kind">{formatName(visit)}</Badge>
                </td>
                <td className="num">{visit.codeCount || ''}</td>
                <td className="num">{visit.letterCount || ''}</td>
                <td>{visit.hasNote ? <Badge tone="green">Note ready</Badge> : <Badge>No note yet</Badge>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Dashboard() {
  const upgraded = useSearchParams().get('upgraded');
  const { user } = useScribeUser({ needsOnboarding: true });
  const { visits, usage, billing } = useDashboardData(Boolean(user), Boolean(upgraded));
  const [query, setQuery] = useState('');
  if (!user) return <ShellLoading />;

  const turningOn = Boolean(upgraded) && billing?.plan === 'free';
  const needle = query.trim().toLowerCase();
  const shown = visits?.filter((visit) => !needle || visit.title.toLowerCase().includes(needle)) ?? [];
  const newVisit = (
    <a className="sc-btn act" href="/scribe/visit">
      <Mic aria-hidden="true" />
      New visit
    </a>
  );

  return (
    <AppShell user={user} title="Visits" icon={ListChecks} usage={usage} billing={billing}>
      <PageBody>
        {upgraded && billing && !turningOn ? (
          <p className="sc-info" role="status">
            <Info aria-hidden="true" />
            Thanks! Your {billing.plan === 'team' ? 'Team' : 'Pro'} plan is on. Notes have no limit now.
          </p>
        ) : null}
        {turningOn ? (
          <p className="sc-info" role="status">
            <Info aria-hidden="true" />
            Payment received. Your plan can take a minute to turn on. Reload this page if it still says Free.
          </p>
        ) : null}
        {visits?.length ? (
          <>
            <div className="sc-toolbar">
              <label className="sc-search">
                <Search aria-hidden="true" />
                <span className="sr-only">Find a visit</span>
                <input className="sc-input" type="search" placeholder="Find a visit" value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
              <span className="grow" />
              <span className="sc-count">
                {visits.length} {visits.length === 1 ? 'visit' : 'visits'} on this device
              </span>
            </div>
            {shown.length ? <VisitsTable visits={shown} /> : <Empty icon={Search} title="No matches" line="Try another word from the visit label." compact />}
          </>
        ) : null}
        {visits?.length === 0 ? (
          <Empty icon={Mic} title="Record your first visit" line="Visits and their notes are saved on this device only." action={newVisit} />
        ) : null}
      </PageBody>
    </AppShell>
  );
}
