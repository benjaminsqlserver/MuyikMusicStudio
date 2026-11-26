"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { Badge, cx, Logo, Spinner } from "./ui";

const NAV = [
  { href: "/dashboard", label: "Projects", icon: "M4 6h16M4 12h16M4 18h10" },
  { href: "/tutor", label: "Chord Tutor", icon: "M3 6l9-3 9 3-9 3zM7 8v5c0 2 10 2 10 0V8M21 6v7" },
  { href: "/midi", label: "Excel to MIDI", icon: "M9 18V5l12-2v13M9 18a3 3 0 11-6 0 3 3 0 016 0zM21 16a3 3 0 11-6 0 3 3 0 016 0z" },
  { href: "/piano", label: "Virtual Piano", icon: "M4 5h16v14H4zM9 5v9M15 5v9M12 14v5" },
  { href: "/chords", label: "Chord Dictionary", icon: "M6 4v16M10 4v16M14 4v16M18 4v16M4 9h16" },
  { href: "/account", label: "Account", icon: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 20a8 8 0 0116 0" },
];

export default function AppShell({ children }: { children: ReactNode }) {
  const { me, loading, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => { if (!loading && !me) router.replace("/login"); }, [loading, me, router]);

  if (loading || !me) return <div className="flex h-screen items-center justify-center text-muted"><Spinner /></div>;
  const nav = me.role === "Admin" ? [...NAV, { href: "/admin", label: "Administration", icon: "M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" }] : NAV;

  return (
    <div className="min-h-screen md:flex">
      <aside className={cx("fixed inset-y-0 left-0 z-30 w-60 border-r border-line bg-surface p-4 transition-transform md:static md:translate-x-0",
        open ? "translate-x-0" : "-translate-x-full")}>
        <Link href="/dashboard" className="mb-6 block"><Logo /></Link>
        <nav className="space-y-1">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setOpen(false)}
              className={cx("flex items-center gap-3 rounded-lg px-3 py-2 text-sm",
                path.startsWith(n.href) ? "bg-surface-2 text-ink" : "text-muted hover:bg-surface-2 hover:text-ink")}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={n.icon} /></svg>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="absolute inset-x-4 bottom-4 space-y-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="truncate text-muted">{me.displayName || me.email}</span>
            <Badge tone={me.plan.code === "FREE" ? "muted" : me.plan.code === "PRO" ? "teal" : "accent"}>{me.plan.name}</Badge>
          </div>
          <button onClick={logout} className="w-full rounded-lg border border-line px-3 py-1.5 text-muted hover:text-ink">Sign out</button>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-20 bg-black/50 md:hidden" onClick={() => setOpen(false)} />}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3 md:hidden">
          <button aria-label="Open menu" onClick={() => setOpen(true)} className="rounded-md border border-line px-2 py-1">☰</button>
          <Logo size={22} />
        </div>
        <main className="mx-auto max-w-7xl p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
