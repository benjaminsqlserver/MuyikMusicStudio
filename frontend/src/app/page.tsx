"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, Plan } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Logo } from "@/components/ui";

const FEATURES = [
  ["AI stem separation", "Split any song into vocals, drums, bass, guitar, piano and more with Demucs neural separation. Mute, solo, pan and download every stem."],
  ["Chord intelligence", "Automatic chords including 7ths, 9ths, 11ths, 13ths, suspended, altered and slash chords — synced to playback with piano and guitar diagrams."],
  ["Practice studio", "Slow down without changing pitch, transpose to any of the 12 keys, loop sections, count in and play with a visual metronome."],
  ["Lyrics transcription", "Word-level synced lyrics with live highlighting. Edit and export to TXT, DOCX or PDF."],
  ["AI mastering", "Loudness, EQ, compression and stereo presets for Gospel Worship, Contemporary Gospel, African Gospel & Highlife, Jazz, Pop, Acoustic and Classical."],
  ["Voice studio", "Record over the track, analyse your pitch, clean up and align vocals, and build harmonies from your own voice."],
];

export default function Home() {
  const { me } = useAuth();
  const [plans, setPlans] = useState<Plan[]>([]);
  useEffect(() => { api<Plan[]>("/api/account/plans").then(setPlans).catch(() => {}); }, []);

  return (
    <div className="brand-gradient min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between p-4 md:p-6">
        <Logo />
        <nav className="flex items-center gap-2 text-sm">
          {me ? <Link href="/dashboard" className="rounded-lg bg-accent px-4 py-2 font-semibold text-accent-ink">Open studio</Link> : (
            <>
              <Link href="/login" className="px-3 py-2 text-muted hover:text-ink">Sign in</Link>
              <Link href="/register" className="rounded-lg bg-accent px-4 py-2 font-semibold text-accent-ink">Start free</Link>
            </>
          )}
        </nav>
      </header>

      <section className="mx-auto max-w-6xl px-4 pb-16 pt-10 md:px-6 md:pt-20">
        <p className="mb-4 text-sm font-medium uppercase tracking-[0.2em] text-teal">For singers, players, worship teams & producers</p>
        <h1 className="max-w-3xl text-4xl font-bold leading-tight md:text-6xl" style={{ fontFamily: "var(--font-display)" }}>
          Hear every part. <span className="text-accent">Learn every chord.</span> Own every mix.
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-muted">
          Muyik Music Studio separates songs into stems, detects keys, tempo, chords and lyrics, and gives you a complete practice and
          production studio in your browser.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href={me ? "/dashboard" : "/register"} className="rounded-lg bg-accent px-6 py-3 font-semibold text-accent-ink">Upload a song</Link>
          <Link href="/piano" className="rounded-lg border border-line px-6 py-3 text-ink hover:border-muted">Try the virtual piano</Link>
        </div>
        <Bars />
      </section>

      <section className="mx-auto grid max-w-6xl gap-4 px-4 pb-20 sm:grid-cols-2 md:px-6 lg:grid-cols-3">
        {FEATURES.map(([t, d]) => (
          <div key={t} className="rounded-xl border border-line bg-surface/80 p-5">
            <h3 className="mb-2 font-semibold">{t}</h3>
            <p className="text-sm text-muted">{d}</p>
          </div>
        ))}
      </section>

      {plans.length > 0 && (
        <section className="mx-auto max-w-6xl px-4 pb-24 md:px-6">
          <h2 className="mb-6 text-2xl font-bold">Plans</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {plans.map((p) => (
              <div key={p.code} className={`rounded-xl border p-6 ${p.code === "PRO" ? "border-accent" : "border-line"} bg-surface`}>
                <h3 className="text-lg font-semibold">{p.name}</h3>
                <p className="my-2 text-3xl font-bold">{p.monthlyPrice === 0 ? "Free" : `$${p.monthlyPrice.toFixed(2)}`}<span className="text-sm font-normal text-muted">{p.monthlyPrice ? " /month" : ""}</span></p>
                <p className="mb-4 text-sm text-muted">{p.description}</p>
                <ul className="space-y-1 text-sm">
                  <li>• {p.maxUploadsPerMonth} uploads / month</li>
                  <li>• {p.stemSeparationLevel}-stem separation</li>
                  <li>• {p.maxProcessingMinutesPerMonth} processing minutes</li>
                  <li>• {p.maxStorageMb >= 1024 ? `${p.maxStorageMb / 1024} GB` : `${p.maxStorageMb} MB`} storage</li>
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
      <footer className="border-t border-line py-6 text-center text-xs text-muted">© {new Date().getFullYear()} Muyik Music Studio</footer>
    </div>
  );
}

function Bars() {
  const colors = ["var(--accent)", "var(--teal)", "var(--violet)", "var(--rose)"];
  return (
    <div className="mt-14 space-y-2 rounded-xl border border-line bg-surface/70 p-4" aria-hidden>
      {["Vocals", "Drums", "Bass", "Keys"].map((name, r) => (
        <div key={name} className="flex items-center gap-3">
          <span className="w-14 text-xs text-muted">{name}</span>
          <div className="flex h-8 flex-1 items-center gap-[2px] overflow-hidden">
            {Array.from({ length: 120 }, (_, i) => {
              const h = 20 + 80 * Math.abs(Math.sin(i * (0.21 + r * 0.07)) * Math.cos(i * 0.05 + r));
              return <span key={i} className="w-[3px] shrink-0 rounded-full opacity-80" style={{ height: `${h}%`, background: colors[r] }} />;
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
