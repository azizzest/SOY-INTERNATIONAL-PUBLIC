import { useId, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from "react";

export interface ActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly emphasis?: "primary" | "secondary" | "quiet" | "danger";
  readonly children: ReactNode;
}

/** Shared button behavior and semantics; presentation is driven by CORE theme tokens. */
export function ActionButton({ emphasis = "secondary", className = "", children, ...props }: ActionButtonProps) {
  return <button className={`chai-action chai-action--${emphasis} ${className}`.trim()} {...props}>{children}</button>;
}

export interface SurfaceProps extends HTMLAttributes<HTMLElement> { readonly children: ReactNode }

export function Surface({ className = "", children, ...props }: SurfaceProps) {
  return <section className={`chai-surface ${className}`.trim()} {...props}>{children}</section>;
}

export interface HeadingBlockProps {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly eyebrow?: ReactNode;
  readonly action?: ReactNode;
  readonly className?: string;
}

/** Page-level title, supporting copy and optional service-backed primary action. */
export function HeadingBlock({ title, description, eyebrow, action, className = "" }: HeadingBlockProps) {
  return <header className={`chai-heading-block ${className}`.trim()}>
    <div className="chai-heading-block__copy">
      {eyebrow && <p className="chai-heading-block__eyebrow">{eyebrow}</p>}
      <h1>{title}</h1>
      {description && <p className="chai-heading-block__description">{description}</p>}
    </div>
    {action && <div className="chai-heading-block__action">{action}</div>}
  </header>;
}

export interface HeroCardProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  readonly title: ReactNode;
  readonly headingLevel?: 1 | 2;
  readonly eyebrow?: ReactNode;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}

/** Large editorial surface for one real next step or source-backed feature state. */
export function HeroCard({ title, headingLevel = 2, eyebrow, description, action, children, className = "", ...props }: HeroCardProps) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return <section className={`chai-hero-card ${className}`.trim()} {...props}>
    <div className="chai-hero-card__content">
      {eyebrow && <p className="chai-hero-card__eyebrow">{eyebrow}</p>}
      <Heading>{title}</Heading>
      {description && <p className="chai-hero-card__description">{description}</p>}
      {children}
      {action && <div className="chai-hero-card__action">{action}</div>}
    </div>
  </section>;
}

export interface StatTileProps extends HTMLAttributes<HTMLElement> {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly detail?: ReactNode;
}

/** Compact label/value surface; callers must pass real service values or explicit empty copy. */
export function StatTile({ label, value, detail, className = "", ...props }: StatTileProps) {
  return <dl className={`chai-stat-tile ${className}`.trim()} {...props}>
    <dt>{label}</dt>
    <dd><span className="chai-stat-tile__value">{value}</span>{detail && <span className="chai-stat-tile__detail">{detail}</span>}</dd>
  </dl>;
}

export interface DataRowProps extends HTMLAttributes<HTMLDListElement> {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly detail?: ReactNode;
}

/** Label/value row that preserves readable wrapping for localized and narrow layouts. */
export function DataRow({ label, value, detail, className = "", ...props }: DataRowProps) {
  return <dl className={`chai-data-row ${className}`.trim()} {...props}>
    <dt className="chai-data-row__label">{label}</dt>
    <dd className="chai-data-row__value">{value}{detail && <span className="chai-data-row__detail">{detail}</span>}</dd>
  </dl>;
}

export function InlineStatus({ children, role = "status" }: { readonly children: ReactNode; readonly role?: "status" | "alert" }) {
  return <p role={role} className="chai-inline-status">{children}</p>;
}

export type StatePanelKind = "loading" | "empty" | "error" | "offline" | "disabled" | "success";

export interface StatePanelProps extends Omit<HTMLAttributes<HTMLElement>, "role" | "title"> {
  readonly state: StatePanelKind;
  readonly title?: ReactNode;
  readonly action?: ReactNode;
  readonly role?: "status" | "alert";
  readonly children: ReactNode;
}

/** Consistent, accessible loading/empty/error/gated state surface; copy stays caller-localized. */
export function StatePanel({ state, title, action, role, className = "", children, ...props }: StatePanelProps) {
  const headingId = useId();
  const messageRole = role ?? (state === "error" && action ? "alert" : "status");
  return <section className={`chai-state-panel chai-state-panel--${state} ${className}`.trim()} data-state={state} {...props}>
    {title && <h2 id={headingId} className="chai-state-panel__title">{title}</h2>}
    <div className="chai-state-panel__message" role={messageRole} aria-labelledby={title ? headingId : undefined}>{children}</div>
    {action && <div className="chai-state-panel__action">{action}</div>}
  </section>;
}

/** Explicit disabled/future capability panel; callers provide localized gate reason. */
export function GatePanel({ title, children, ...props }: Omit<StatePanelProps, "state">) {
  return <StatePanel state="disabled" title={title} {...props}>{children}</StatePanel>;
}

export type StatusTone = "available" | "informational" | "milestone" | "error" | "disabled";

export interface StatusBadgeProps extends HTMLAttributes<HTMLSpanElement> {
  readonly tone: StatusTone;
  readonly children: ReactNode;
}

/** Text-first status treatment; callers supply a visible localized state label. */
export function StatusBadge({ tone, className = "", children, ...props }: StatusBadgeProps) {
  return <span className={`chai-status-badge chai-status-badge--${tone} ${className}`.trim()} data-tone={tone} {...props}>{children}</span>;
}

/** Keep untrusted catalog/profile URLs out of executable and embedded schemes. */
export function safeExternalHref(value: string): string | null {
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function SafeExternalLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  const safeHref = safeExternalHref(href);
  if (!safeHref) return <span>{children}</span>;
  return <a href={safeHref} target="_blank" rel="noopener noreferrer">{children}</a>;
}
