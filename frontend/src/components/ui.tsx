"use client";
import { ButtonHTMLAttributes, ReactNode } from "react";

export function cx(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(" "); }

type Variant = "primary" | "secondary" | "ghost" | "danger";
export function Button({ variant = "secondary", size = "md", className, loading, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; loading?: boolean }) {
  const styles: Record<Variant, string> = {
    primary: "bg-accent text-accent-ink hover:brightness-110 font-semibold",
    secondary: "bg-surface-2 text-ink border border-line hover:border-muted",
    ghost: "text-muted hover:text-ink hover:bg-surface-2",
    danger: "bg-rose/15 text-rose border border-rose/30 hover:bg-rose/25",
  };
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx("inline-flex items-center justify-center gap-2 rounded-lg transition disabled:opacity-50 disabled:cursor-not-allowed",
        size === "sm" ? "px-2.5 py-1 text-xs" : "px-4 py-2 text-sm", styles[variant], className)}
    >
      {loading && <Spinner small />}
      {children}
    </button>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("rounded-xl border border-line bg-surface p-4", className)}>
      {(title || actions) && (
        <header className="mb-3 flex items-center justify-between gap-2">
          {title && <h3 className="text-sm font-semibold tracking-wide text-ink">{title}</h3>}
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Badge({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "accent" | "teal" | "rose" | "violet" }) {
  const t = {
    muted: "bg-surface-2 text-muted border-line",
    accent: "bg-accent/15 text-accent border-accent/30",
    teal: "bg-teal/15 text-teal border-teal/30",
    rose: "bg-rose/15 text-rose border-rose/30",
    violet: "bg-violet/15 text-violet border-violet/30",
  }[tone];
  return <span className={cx("inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium", t)}>{children}</span>;
}

export function Spinner({ small }: { small?: boolean }) {
  return <span className={cx("inline-block animate-spin rounded-full border-2 border-current border-t-transparent", small ? "h-3.5 w-3.5" : "h-6 w-6")} />;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export const inputCls = "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink outline-none focus:border-accent";

export function Slider({ label, value, min, max, step = 1, onChange, format }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string;
}) {
  return (
    <label className="block text-xs">
      <span className="flex justify-between text-muted"><span>{label}</span><span className="text-ink tabular-nums">{format ? format(value) : value}</span></span>
      <input type="range" className="w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; locked?: boolean }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="scrollbar-thin flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)}
          className={cx("whitespace-nowrap border-b-2 px-3 py-2 text-sm transition",
            value === t.id ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink")}>
          {t.label}{t.locked && <span className="ml-1 text-xs text-accent">★</span>}
        </button>
      ))}
    </div>
  );
}

export function ErrorText({ error }: { error?: string | null }) {
  return error ? <p className="rounded-lg border border-rose/30 bg-rose/10 px-3 py-2 text-sm text-rose">{error}</p> : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>;
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="9" fill="var(--accent)" />
        <path d="M7 22V11l5 6 4-6 4 6 5-6v11" fill="none" stroke="var(--accent-ink)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="font-semibold tracking-tight" style={{ fontFamily: "var(--font-display)" }}>
        Muyik<span className="text-accent"> Music Studio</span>
      </span>
    </span>
  );
}

export function UpgradeNote({ feature }: { feature: string }) {
  return (
    <div className="rounded-lg border border-accent/30 bg-accent/10 p-3 text-sm">
      <b className="text-accent">{feature}</b> is part of a higher plan. <a href="/account?tab=subscription" className="underline">Upgrade</a> to unlock it.
    </div>
  );
}
