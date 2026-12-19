'use client';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

// Shared parts for the scribe's in-app screens, after Omniscient's: icon buttons with tooltips, tags, tabs,
// table headers with icons, Notion-style property rows and empty screens.

type IconButtonProps = {
  label: string;
  icon: LucideIcon;
  onClick?: () => void;
  href?: string;
  tone?: 'danger' | 'done';
  disabled?: boolean;
};

// A round gray button that shows its label as a tooltip and to screen readers.
export function IconButton({ label, icon: Icon, onClick, href, tone, disabled }: IconButtonProps) {
  const className = `sc-icon-btn${tone ? ` ${tone}` : ''}`;
  if (href) {
    return (
      <Link className={className} href={href} aria-label={label} data-tip={label}>
        <Icon aria-hidden="true" />
      </Link>
    );
  }
  return (
    <button className={className} type="button" aria-label={label} data-tip={label} onClick={onClick} disabled={disabled}>
      <Icon aria-hidden="true" />
    </button>
  );
}

export type BadgeTone = 'gray' | 'green' | 'blue' | 'orange' | 'teal' | 'kind';

export function Badge({ tone = 'gray', icon: Icon, children }: { tone?: BadgeTone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={`sc-badge ${tone}`}>
      {Icon ? <Icon aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

// A table header cell with its gray icon.
export function Th({ icon: Icon, children, className }: { icon?: LucideIcon; children?: ReactNode; className?: string }) {
  return (
    <th scope="col" className={className}>
      <span className="sc-th">
        {Icon ? <Icon aria-hidden="true" /> : null}
        {children}
      </span>
    </th>
  );
}

export type TabItem<T extends string> = { id: T; label: string; icon: LucideIcon; count?: number; disabled?: boolean };

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: TabItem<T>[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div className="sc-tabs" role="tablist" aria-label={label}>
      {tabs.map(({ id, label: name, icon: Icon, count, disabled }) => (
        <button
          key={id}
          className="sc-tab"
          type="button"
          role="tab"
          id={`tab-${id}`}
          aria-selected={value === id}
          aria-controls={`panel-${id}`}
          disabled={disabled}
          onClick={() => onChange(id)}
        >
          <Icon aria-hidden="true" />
          {name}
          {count ? <span className="sc-tab-count">{count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`}>
      {children}
    </div>
  );
}

// One field in a property list: a gray icon and name on the left, the value on the right.
export function Prop({ icon: Icon, label, htmlFor, children }: { icon: LucideIcon; label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="sc-prop">
      <dt>
        <Icon aria-hidden="true" />
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Props({ children }: { children: ReactNode }) {
  return <dl className="sc-props">{children}</dl>;
}

export function Empty({ icon: Icon, title, line, action, compact }: { icon: LucideIcon; title: string; line?: string; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={`sc-empty${compact ? ' compact' : ''}`}>
      <span className="sc-empty-icon" aria-hidden="true">
        <Icon />
      </span>
      <h3>{title}</h3>
      {line ? <p>{line}</p> : null}
      {action}
    </div>
  );
}

export function CardHead({ icon: Icon, title, id, children }: { icon: LucideIcon; title: string; id?: string; children?: ReactNode }) {
  return (
    <div className="sc-card-head">
      <h2 id={id}>
        <Icon aria-hidden="true" />
        {title}
      </h2>
      {children}
    </div>
  );
}
