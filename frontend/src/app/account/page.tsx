"use client";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Button, Card, ErrorText, Field, inputCls, Tabs } from "@/components/ui";
import { api, Plan } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type Tab = "profile" | "settings" | "subscription" | "security";

export default function AccountPage() {
  return <AppShell><Suspense><Account /></Suspense></AppShell>;
}

function Account() {
  const initial = (useSearchParams().get("tab") as Tab) || "profile";
  const [tab, setTab] = useState<Tab>(initial);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Account</h1>
      <Tabs tabs={[{ id: "profile", label: "Profile" }, { id: "settings", label: "Preferences" }, { id: "subscription", label: "Subscription" }, { id: "security", label: "Security" }]} value={tab} onChange={setTab} />
      {tab === "profile" && <Profile />}
      {tab === "settings" && <Settings />}
      {tab === "subscription" && <Subscription />}
      {tab === "security" && <Security />}
    </div>
  );
}

function useSaver() {
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, ok = "Saved.") => {
    setMsg(null); setError(null);
    try { await fn(); setMsg(ok); } catch (e) { setError((e as Error).message); }
  };
  return { msg, error, run };
}

function Profile() {
  const { refresh } = useAuth();
  const [p, setP] = useState({ displayName: "", bio: "", country: "", primaryInstrument: "", skillLevel: "" });
  const { msg, error, run } = useSaver();
  useEffect(() => { api<typeof p>("/api/account/profile").then((x) => x && setP({ ...p, ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v ?? ""])) })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (e: FormEvent) => { e.preventDefault(); run(async () => { await api("/api/account/profile", { method: "PUT", json: p }); await refresh(); }); };
  return (
    <Card>
      <form onSubmit={save} className="grid gap-4 md:grid-cols-2">
        <Field label="Display name"><input className={inputCls} required value={p.displayName} onChange={(e) => setP({ ...p, displayName: e.target.value })} /></Field>
        <Field label="Country"><input className={inputCls} value={p.country} onChange={(e) => setP({ ...p, country: e.target.value })} /></Field>
        <Field label="Primary instrument"><input className={inputCls} placeholder="Keys, guitar, vocals…" value={p.primaryInstrument} onChange={(e) => setP({ ...p, primaryInstrument: e.target.value })} /></Field>
        <Field label="Skill level">
          <select className={inputCls} value={p.skillLevel} onChange={(e) => setP({ ...p, skillLevel: e.target.value })}>
            <option value="">—</option><option>Beginner</option><option>Intermediate</option><option>Advanced</option><option>Professional</option>
          </select>
        </Field>
        <div className="md:col-span-2"><Field label="Bio"><textarea className={inputCls} rows={3} value={p.bio} onChange={(e) => setP({ ...p, bio: e.target.value })} /></Field></div>
        <div className="md:col-span-2 flex items-center gap-3"><Button variant="primary">Save profile</Button>{msg && <span className="text-sm text-teal">{msg}</span>}</div>
        <div className="md:col-span-2"><ErrorText error={error} /></div>
      </form>
    </Card>
  );
}

function Settings() {
  const [s, setS] = useState<Record<string, string | number | boolean> | null>(null);
  const { msg, error, run } = useSaver();
  useEffect(() => { api<Record<string, string | number | boolean>>("/api/account/settings").then(setS); }, []);
  if (!s) return null;
  const set = (k: string, v: string | number | boolean) => setS({ ...s, [k]: v });
  return (
    <Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Default export format"><select className={inputCls} value={String(s.defaultExportFormat)} onChange={(e) => set("defaultExportFormat", e.target.value)}><option value="wav">WAV</option><option value="mp3">MP3</option><option value="flac">FLAC</option></select></Field>
        <Field label="Chord diagrams"><select className={inputCls} value={String(s.chordDiagramInstrument)} onChange={(e) => set("chordDiagramInstrument", e.target.value)}><option value="piano">Piano</option><option value="guitar">Guitar</option><option value="both">Both</option></select></Field>
        <Field label="Count-in bars"><input type="number" min={0} max={4} className={inputCls} value={Number(s.countInBars)} onChange={(e) => set("countInBars", Number(e.target.value))} /></Field>
        <Field label="Preferred lyrics language"><select className={inputCls} value={String(s.preferredLanguage)} onChange={(e) => set("preferredLanguage", e.target.value)}><option value="auto">Auto-detect</option><option value="en">English</option><option value="yo">Yoruba</option><option value="ig">Igbo</option><option value="ha">Hausa</option><option value="fr">French</option></select></Field>
        <Field label="Editor mode"><select className={inputCls} value={String(s.editorMode)} onChange={(e) => set("editorMode", e.target.value)}><option value="simple">Simple Practice Mode</option><option value="advanced">Advanced Production Mode</option></select></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(s.emailNotifications)} onChange={(e) => set("emailNotifications", e.target.checked)} /> Email notifications</label>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button variant="primary" onClick={() => run(() => api("/api/account/settings", { method: "PUT", json: s }))}>Save preferences</Button>
        {msg && <span className="text-sm text-teal">{msg}</span>}
      </div>
      <ErrorText error={error} />
    </Card>
  );
}

interface SubResponse {
  current: Plan;
  subscriptions: { userSubscriptionId: string; status: string; startedAt: string; endsAt?: string; autoRenew: boolean; plan?: Plan }[];
  payments: { paymentId: string; amount: number; currency: string; status: string; provider: string; providerReference?: string; createdAt: string }[];
}

function Subscription() {
  const { refresh } = useAuth();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [sub, setSub] = useState<SubResponse | null>(null);
  const { msg, error, run } = useSaver();
  const load = () => { api<Plan[]>("/api/account/plans").then(setPlans); api<SubResponse>("/api/account/subscription").then(setSub); };
  useEffect(load, []);
  const choose = (code: string) => run(async () => {
    const r = await api<{ status: string }>("/api/account/subscription", { method: "POST", json: { planCode: code } });
    await refresh(); load();
    if (r.status !== "Active") throw new Error("Payment pending — your plan activates once the payment is confirmed.");
  }, "Plan updated.");

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((p) => {
          const current = sub?.current.code === p.code;
          return (
            <Card key={p.code} className={current ? "border-accent" : ""}>
              <div className="flex items-center justify-between"><h3 className="text-lg font-semibold">{p.name}</h3>{current && <Badge tone="accent">Current</Badge>}</div>
              <p className="my-1 text-2xl font-bold">{p.monthlyPrice ? `$${p.monthlyPrice.toFixed(2)}` : "Free"}<span className="text-sm font-normal text-muted">{p.monthlyPrice ? "/mo" : ""}</span></p>
              <p className="mb-3 text-sm text-muted">{p.description}</p>
              <ul className="mb-4 space-y-0.5 text-sm">
                <li>{p.maxUploadsPerMonth} uploads/month · {p.maxProjects} projects</li>
                <li>{p.stemSeparationLevel}-stem separation</li>
                <li>{p.maxProcessingMinutesPerMonth} processing min/month</li>
                <li>Up to {p.maxFileSizeMb} MB per file</li>
                {p.lyricsTranscription && <li>✓ Lyrics transcription</li>}
                {p.advancedChords && <li>✓ Advanced chord detection</li>}
                {p.mastering && <li>✓ AI mastering</li>}
                {p.voiceStudio && <li>✓ Voice Studio</li>}
                {p.batchProcessing && <li>✓ Batch processing</li>}
                {p.priorityProcessing && <li>✓ Priority processing</li>}
              </ul>
              <Button variant={current ? "secondary" : "primary"} disabled={current} className="w-full" onClick={() => choose(p.code)}>{current ? "Your plan" : `Switch to ${p.name}`}</Button>
            </Card>
          );
        })}
      </div>
      {msg && <p className="text-sm text-teal">{msg}</p>}
      <ErrorText error={error} />
      <Card title="Billing history" actions={sub?.current.code !== "FREE" && <Button size="sm" variant="ghost" onClick={() => run(() => api("/api/account/subscription/cancel", { method: "POST" }), "Auto-renew turned off.")}>Cancel auto-renew</Button>}>
        {sub?.payments.length ? (
          <ul className="divide-y divide-line text-sm">
            {sub.payments.map((p) => (
              <li key={p.paymentId} className="flex justify-between py-2"><span>{new Date(p.createdAt).toLocaleDateString()} · {p.providerReference}</span><span>{p.currency} {p.amount.toFixed(2)} <Badge tone={p.status === "Succeeded" ? "teal" : "accent"}>{p.status}</Badge></span></li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">No payments yet.</p>}
      </Card>
    </div>
  );
}

function Security() {
  const [f, setF] = useState({ currentPassword: "", newPassword: "" });
  const { msg, error, run } = useSaver();
  return (
    <Card title="Change password">
      <form onSubmit={(e) => { e.preventDefault(); run(() => api("/api/auth/change-password", { method: "POST", json: f }), "Password changed."); }} className="max-w-md space-y-3">
        <Field label="Current password"><input type="password" className={inputCls} required value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} /></Field>
        <Field label="New password" hint="At least 8 characters with letters and numbers."><input type="password" minLength={8} className={inputCls} required value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} /></Field>
        <Button variant="primary">Update password</Button>
        {msg && <p className="text-sm text-teal">{msg}</p>}
        <ErrorText error={error} />
      </form>
    </Card>
  );
}
