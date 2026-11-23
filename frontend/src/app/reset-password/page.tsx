"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useState } from "react";
import AuthCard from "@/components/AuthCard";
import { Button, ErrorText, Field, inputCls } from "@/components/ui";
import { api } from "@/lib/api";

function ResetForm() {
  const token = useSearchParams().get("token") || "";
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await api("/api/auth/reset-password", { method: "POST", json: { token, newPassword: password } }); setDone(true); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  return done ? (
    <p className="text-sm">Password updated. <Link href="/login" className="text-accent">Sign in</Link></p>
  ) : (
    <form onSubmit={submit} className="space-y-4">
      <Field label="New password" hint="At least 8 characters with letters and numbers.">
        <input className={inputCls} type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <ErrorText error={error} />
      <Button variant="primary" className="w-full" loading={busy} disabled={!token}>Set new password</Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return <AuthCard title="Choose a new password"><Suspense><ResetForm /></Suspense></AuthCard>;
}
