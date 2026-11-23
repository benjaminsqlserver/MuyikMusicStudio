"use client";
import { useCallback, useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Button, Card, ErrorText, inputCls, Tabs } from "@/components/ui";
import { api, formatBytes, Job, Plan } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type Tab = "overview" | "plans" | "users" | "payments" | "jobs" | "audit";

export default function AdminPage() {
  return <AppShell><Admin /></AppShell>;
}

function Admin() {
  const { me } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");
  if (me?.role !== "Admin") return <p className="text-muted">Administrators only.</p>;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Administration</h1>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Health & storage" }, { id: "plans", label: "Plans & limits" }, { id: "users", label: "Users" }, { id: "payments", label: "Payments" }, { id: "jobs", label: "Processing queue" }, { id: "audit", label: "Audit log" }]} />
      {tab === "overview" && <Overview />}
      {tab === "plans" && <Plans />}
      {tab === "users" && <Users />}
      {tab === "payments" && <Payments />}
      {tab === "jobs" && <Jobs />}
      {tab === "audit" && <Audit />}
    </div>
  );
}

interface Storage {
  byCategory: { category: string; files: number; bytes: number }[];
  topUsers: { userId: string; bytes: number; files: number }[];
  databaseFiles: { name: string; type: string; path: string; sizeBytes: number; usedBytes?: number }[];
  transactionLog?: { totalBytes: number; usedBytes: number; usedPercent: number };
  totalAudioBytes: number;
}
interface Health { aiService: { status: string; engines: Record<string, string> } | null; queue: { queued: number; running: number; failed24h: number } }

function Overview() {
  const [storage, setStorage] = useState<Storage | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [backup, setBackup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Storage>("/api/admin/storage").then(setStorage).catch((e) => setError(e.message));
    api<Health>("/api/admin/health").then(setHealth).catch(() => {});
  }, []);
  const runBackup = async () => {
    setBusy(true); setError(null);
    try { const r = await api<{ path: string }>("/api/admin/backup", { method: "POST", json: {} }); setBackup(`Backup written and verified: ${r.path}`); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Services">
        {health && (
          <div className="space-y-2 text-sm">
            <p>AI service: {health.aiService ? <Badge tone="teal">online</Badge> : <Badge tone="rose">unreachable</Badge>}</p>
            {health.aiService && <div className="flex flex-wrap gap-1.5">{Object.entries(health.aiService.engines).map(([k, v]) => <Badge key={k}>{k}: {v}</Badge>)}</div>}
            <p>Queue: <Badge tone="accent">{health.queue.queued} queued</Badge> <Badge tone="violet">{health.queue.running} running</Badge> <Badge tone="rose">{health.queue.failed24h} failed (24h)</Badge></p>
          </div>
        )}
      </Card>
      <Card title="Backup & recovery" actions={<Button size="sm" variant="primary" onClick={runBackup} loading={busy}>Run full backup</Button>}>
        <p className="text-sm text-muted">Creates a COPY_ONLY, CHECKSUM backup of the database (including all audio) and verifies it with RESTORE VERIFYONLY. See docs/ADMINISTRATION.md for scheduled backups and restore procedures.</p>
        {backup && <p className="mt-2 text-sm text-teal">{backup}</p>}
        <ErrorText error={error} />
      </Card>
      {storage && (
        <>
          <Card title={`Audio in SQL Server · ${formatBytes(storage.totalAudioBytes)}`}>
            <ul className="space-y-1 text-sm">
              {storage.byCategory.sort((a, b) => b.bytes - a.bytes).map((c) => (
                <li key={c.category} className="flex justify-between"><span>{c.category}</span><span className="text-muted">{c.files} files · {formatBytes(c.bytes)}</span></li>
              ))}
            </ul>
          </Card>
          <Card title="Database files & transaction log">
            <ul className="space-y-1 text-sm">
              {storage.databaseFiles.map((f) => (
                <li key={f.name} className="flex justify-between gap-2"><span className="truncate" title={f.path}>{f.name} <Badge>{f.type}</Badge></span><span className="text-muted">{formatBytes(f.usedBytes ?? 0)} / {formatBytes(f.sizeBytes)}</span></li>
              ))}
            </ul>
            {storage.transactionLog && <p className="mt-2 text-sm">Log used: {storage.transactionLog.usedPercent.toFixed(1)}% of {formatBytes(storage.transactionLog.totalBytes)}</p>}
          </Card>
        </>
      )}
    </div>
  );
}

function Plans() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<Plan[]>("/api/admin/plans").then(setPlans); }, []);
  const update = (i: number, k: keyof Plan, v: unknown) => setPlans(plans.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  const save = async (p: Plan) => {
    setMsg(null); setError(null);
    try { await api(`/api/admin/plans/${p.subscriptionPlanId}`, { method: "PUT", json: p }); setMsg(`${p.name} saved.`); } catch (e) { setError((e as Error).message); }
  };
  const nums: [keyof Plan, string][] = [["monthlyPrice", "Price / month"], ["maxUploadsPerMonth", "Uploads / month"], ["maxProjects", "Projects"], ["maxStorageMb", "Storage (MB)"], ["maxFileSizeMb", "Max file (MB)"], ["maxProcessingMinutesPerMonth", "Processing min / month"], ["stemSeparationLevel", "Stems (2/4/6)"]];
  const flags: [keyof Plan, string][] = [["advancedChords", "Advanced chords"], ["lyricsTranscription", "Lyrics"], ["mastering", "Mastering"], ["voiceStudio", "Voice Studio"], ["batchProcessing", "Batch"], ["priorityProcessing", "Priority"], ["fullPracticeStudio", "Full practice studio"], ["isActive", "Active"]];
  return (
    <div className="space-y-4">
      {msg && <p className="text-sm text-teal">{msg}</p>}
      <ErrorText error={error} />
      <div className="grid gap-4 lg:grid-cols-3">
        {plans.map((p, i) => (
          <Card key={p.code} title={<>{p.code} <input className="ml-2 rounded border border-line bg-bg px-2 py-0.5 text-sm" value={p.name} onChange={(e) => update(i, "name", e.target.value)} /></>}>
            <textarea className={inputCls} rows={2} value={p.description} onChange={(e) => update(i, "description", e.target.value)} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              {nums.map(([k, l]) => (
                <label key={k} className="text-xs text-muted">{l}<input type="number" className={inputCls} value={Number(p[k])} onChange={(e) => update(i, k, Number(e.target.value))} /></label>
              ))}
              <label className="text-xs text-muted">Export quality
                <select className={inputCls} value={p.maxExportQuality} onChange={(e) => update(i, "maxExportQuality", e.target.value)}><option>standard</option><option>high</option><option>studio</option></select>
              </label>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1 text-sm">
              {flags.map(([k, l]) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={Boolean(p[k])} onChange={(e) => update(i, k, e.target.checked)} /> {l}</label>)}
            </div>
            <Button variant="primary" className="mt-3 w-full" onClick={() => save(p)}>Save {p.name}</Button>
          </Card>
        ))}
      </div>
    </div>
  );
}

interface AdminUser { userId: string; email: string; role: string; isActive: boolean; displayName?: string; plan: string; storageBytes: number; projects: number; createdAt: string; lastLoginAt?: string }

function Users() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { api<AdminUser[]>(`/api/admin/users?q=${encodeURIComponent(q)}`).then(setUsers).catch((e) => setError(e.message)); }, [q]);
  useEffect(load, [load]);
  const patch = async (id: string, body: Record<string, unknown>) => { setError(null); try { await api(`/api/admin/users/${id}`, { method: "PUT", json: body }); load(); } catch (e) { setError((e as Error).message); } };
  return (
    <Card title="Users" actions={<input className="rounded-md border border-line bg-bg px-2 py-1 text-sm" placeholder="Search email" value={q} onChange={(e) => setQ(e.target.value)} />}>
      <ErrorText error={error} />
      <div className="scrollbar-thin overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="text-xs uppercase text-muted"><tr><th className="py-2">User</th><th>Plan</th><th>Role</th><th>Storage</th><th>Projects</th><th>Last login</th><th>Status</th></tr></thead>
          <tbody className="divide-y divide-line">
            {users.map((u) => (
              <tr key={u.userId}>
                <td className="py-2"><b>{u.displayName}</b><br /><span className="text-xs text-muted">{u.email}</span></td>
                <td><select className="rounded border border-line bg-bg px-1 py-0.5" value={u.plan} onChange={(e) => patch(u.userId, { planCode: e.target.value })}><option>FREE</option><option>PRO</option><option>STUDIO</option></select></td>
                <td><select className="rounded border border-line bg-bg px-1 py-0.5" value={u.role} onChange={(e) => patch(u.userId, { role: e.target.value })}><option>User</option><option>Admin</option></select></td>
                <td>{formatBytes(u.storageBytes)}</td>
                <td>{u.projects}</td>
                <td className="text-xs text-muted">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "—"}</td>
                <td><Button size="sm" variant={u.isActive ? "ghost" : "danger"} onClick={() => patch(u.userId, { isActive: !u.isActive })}>{u.isActive ? "Active" : "Disabled"}</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Payments() {
  const [payments, setPayments] = useState<{ paymentId: string; userId: string; amount: number; currency: string; status: string; provider: string; providerReference?: string; createdAt: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = () => { api<typeof payments>("/api/admin/payments").then(setPayments).catch((e) => setError(e.message)); };
  useEffect(load, []);
  return (
    <Card title="Payments">
      <ErrorText error={error} />
      <ul className="divide-y divide-line text-sm">
        {payments.map((p) => (
          <li key={p.paymentId} className="flex flex-wrap items-center gap-2 py-2">
            <span className="flex-1">{new Date(p.createdAt).toLocaleString()} · {p.providerReference} · <span className="text-muted">{p.provider}</span></span>
            <span>{p.currency} {p.amount.toFixed(2)}</span>
            <Badge tone={p.status === "Succeeded" ? "teal" : "accent"}>{p.status}</Badge>
            {p.status === "Pending" && <Button size="sm" onClick={async () => { try { await api(`/api/admin/payments/${p.paymentId}/approve`, { method: "POST" }); load(); } catch (e) { setError((e as Error).message); } }}>Approve</Button>}
          </li>
        ))}
        {payments.length === 0 && <li className="py-2 text-muted">No payments.</li>}
      </ul>
    </Card>
  );
}

function Jobs() {
  const [status, setStatus] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  useEffect(() => { api<Job[]>(`/api/admin/jobs${status ? `?status=${status}` : ""}`).then(setJobs); }, [status]);
  return (
    <Card title="Processing jobs" actions={<select className="rounded-md border border-line bg-bg px-2 py-1 text-sm" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option>Queued</option><option>Running</option><option>Completed</option><option>Failed</option></select>}>
      <ul className="divide-y divide-line text-sm">
        {jobs.map((j) => (
          <li key={j.jobId} className="py-2">
            <div className="flex flex-wrap items-center gap-2"><b className="w-28">{j.jobType}</b><Badge>{j.status}</Badge><span className="text-xs text-muted">attempts {j.attempts} · {new Date(j.createdAt).toLocaleString()}</span></div>
            {j.errorMessage && <p className="text-xs text-rose">{j.errorMessage}</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Audit() {
  const [logs, setLogs] = useState<{ auditLogId: number; userId?: string; action: string; entityType?: string; entityId?: string; details?: string; ipAddress?: string; createdAt: string }[]>([]);
  useEffect(() => { api<typeof logs>("/api/admin/audit-logs?take=300").then(setLogs); }, []);
  return (
    <Card title="Audit log">
      <div className="scrollbar-thin max-h-[600px] overflow-auto">
        <table className="w-full min-w-[720px] text-left text-xs">
          <thead className="uppercase text-muted"><tr><th className="py-1">Time</th><th>Action</th><th>Entity</th><th>Details</th><th>IP</th></tr></thead>
          <tbody className="divide-y divide-line">
            {logs.map((l) => (
              <tr key={l.auditLogId}><td className="py-1 whitespace-nowrap">{new Date(l.createdAt).toLocaleString()}</td><td>{l.action}</td><td>{l.entityType} {l.entityId?.slice(0, 8)}</td><td className="max-w-[300px] truncate" title={l.details}>{l.details}</td><td>{l.ipAddress}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
