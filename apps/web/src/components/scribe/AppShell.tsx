'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ChevronRight,
  CreditCard,
  LayoutTemplate,
  ListChecks,
  LogOut,
  Mic,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ScribeBilling, ScribeUsage } from '@libertino/contracts';
import { getBilling, getUsage } from '@/lib/scribeApi';
import { scribeAuth, SCRIBE_HOME, type ScribeUser } from '@/lib/scribeAuth';
import { ScribeLogo } from './ScribeLogo';
import { Badge, IconButton } from './ui';

const NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: SCRIBE_HOME, label: 'Visits', icon: ListChecks },
  { href: '/scribe/templates', label: 'Templates', icon: LayoutTemplate },
];
const ACCOUNT_NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: '/scribe/plans', label: 'Plan', icon: CreditCard },
  { href: '/scribe/team', label: 'Team', icon: Users },
  { href: '/scribe/settings', label: 'Settings', icon: Settings },
];

const PERCENT = 100;
const INITIALS = 2;

// Splits on runs of spaces: matches the gap in "Dana  Rivera", not anything in "Dana".
// https://regex101.com/?regex=%5Cs%2B&testString=Dana%20%20Rivera
const SPACES = /\s+/;

const initials = (name: string) =>
  name
    .split(SPACES)
    .filter(Boolean)
    .slice(0, INITIALS)
    .map((word) => word[0]?.toUpperCase())
    .join('');

const orNull = async <T,>(load: () => Promise<T>) => {
  try {
    return await load();
  } catch {
    return null;
  }
};

// This month's note count and the plan, for the sidebar. A page that already has them passes them in.
const useAccount = (given: { usage?: ScribeUsage | null; billing?: ScribeBilling | null }) => {
  const [usage, setUsage] = useState<ScribeUsage | null>(null);
  const [billing, setBilling] = useState<ScribeBilling | null>(null);
  const loadUsage = given.usage === undefined;
  const loadBilling = given.billing === undefined;
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const [count, plan] = await Promise.all([loadUsage ? orNull(getUsage) : null, loadBilling ? orNull(getBilling) : null]);
      if (cancelled) return;
      setUsage(count);
      setBilling(plan);
    };
    if (loadUsage || loadBilling) void load();
    return () => {
      cancelled = true;
    };
  }, [loadUsage, loadBilling]);
  return { usage: loadUsage ? usage : (given.usage ?? null), billing: loadBilling ? billing : (given.billing ?? null) };
};

const PLAN_NAME: Record<ScribeBilling['plan'], string> = { free: 'Free', pro: 'Pro', team: 'Team' };

function UsageCard({ usage, billing }: { usage: ScribeUsage | null; billing: ScribeBilling | null }) {
  const plan = billing?.plan ?? (usage && usage.limit === null ? 'pro' : 'free');
  if (plan !== 'free') {
    const seats = plan === 'team' && billing?.role === 'owner' ? ` for ${billing.seats} seats` : '';
    return (
      <div className="sc-usage">
        <div className="sc-usage-top">
          <Badge tone="teal">{PLAN_NAME[plan]}</Badge>
        </div>
        <p>
          {PLAN_NAME[plan]}: unlimited notes{seats}.
        </p>
      </div>
    );
  }
  const limit = usage?.limit ?? null;
  const share = usage && limit ? Math.min(PERCENT, Math.round((usage.used / limit) * PERCENT)) : 0;
  return (
    <div className="sc-usage">
      <div className="sc-usage-top">
        <Badge>Free</Badge>
      </div>
      {usage && limit !== null ? (
        <>
          <div className="sc-meter-bar" aria-hidden="true">
            <i style={{ width: `${share}%` }} />
          </div>
          <p>
            {usage.used} of {limit} notes used this month.
          </p>
        </>
      ) : null}
      <Link className="sc-btn act" href="/scribe/plans">
        {billing?.trialOpen ? 'Try Pro free for 7 days' : 'Upgrade to Pro'}
      </Link>
    </div>
  );
}

function NavLinks({ items, here }: { items: typeof NAV; here: string }) {
  return items.map(({ href, label, icon: Icon }) => (
    <Link key={href} href={href} aria-current={here === href ? 'page' : undefined}>
      <Icon aria-hidden="true" />
      {label}
    </Link>
  ));
}

export type Crumb = { href: string; label: string; icon?: LucideIcon };

type ShellProps = {
  user: ScribeUser;
  title: string;
  icon?: LucideIcon;
  crumbs?: Crumb[];
  actions?: ReactNode;
  children: ReactNode;
  usage?: ScribeUsage | null;
  billing?: ScribeBilling | null;
};

// The frame of every in-app screen: the sidebar on the shell and the page as one white panel with a header.
export function AppShell({ user, title, icon: Icon, crumbs = [], actions, children, usage, billing }: ShellProps) {
  const router = useRouter();
  const here = usePathname();
  const account = useAccount({ usage, billing });

  const signOut = async () => {
    await scribeAuth.signOut();
    router.replace('/scribe/login');
  };

  return (
    <div className="sc-app">
      <aside className="sc-side" aria-label="Libertino">
        <div className="sc-side-top">
          <ScribeLogo href={SCRIBE_HOME} />
        </div>
        {/* A full page load, so a visit that's open starts fresh. */}
        <a className="sc-btn act" href="/scribe/visit">
          <Mic aria-hidden="true" />
          New visit
        </a>
        <nav className="sc-nav" aria-label="Main">
          <NavLinks items={NAV} here={here} />
          <p className="sc-nav-label">Account</p>
          <NavLinks items={ACCOUNT_NAV} here={here} />
        </nav>
        <div className="sc-side-foot">
          <UsageCard usage={account.usage} billing={account.billing} />
          <div className="sc-me">
            <span className="sc-face" aria-hidden="true">
              {initials(user.name)}
            </span>
            <span className="sc-me-text">
              <b>{user.name}</b>
              <span>{user.email}</span>
            </span>
            <IconButton label="Log out" icon={LogOut} onClick={signOut} />
          </div>
        </div>
      </aside>
      <div className="sc-page">
        <header className="sc-page-head">
          <div className="sc-crumbs">
            {crumbs.map((crumb) => (
              <span key={crumb.href} className="sc-crumb">
                <Link href={crumb.href}>
                  {crumb.icon ? <crumb.icon aria-hidden="true" width={15} height={15} /> : null}
                  {crumb.label}
                </Link>
                <ChevronRight aria-hidden="true" />
              </span>
            ))}
            <h1 className="sc-page-title">
              {Icon ? <Icon aria-hidden="true" /> : null}
              {title}
            </h1>
          </div>
          {actions ? <div className="sc-page-actions">{actions}</div> : null}
        </header>
        {children}
      </div>
    </div>
  );
}

export function PageBody({ children, narrow }: { children: ReactNode; narrow?: boolean }) {
  return <main className={`sc-page-body${narrow ? ' narrow' : ''}`}>{children}</main>;
}

export function ShellLoading() {
  return (
    <div className="sc-loading" role="status">
      Loading
    </div>
  );
}
