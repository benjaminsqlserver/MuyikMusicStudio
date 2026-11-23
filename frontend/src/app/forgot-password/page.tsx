"use client";
import Link from "next/link";
import { FormEvent, useState } from "react";
import AuthCard from "@/components/AuthCard";
import { Button, ErrorText, Field, inputCls } from "@/components/ui";
import { api } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api<{ message: string; devResetToken?: string }>("/api/auth/forgot-password", { method: "POST", json: { email } });
      setMsg(r.message); setDevToken(r.devResetToken ?? null);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  return (
    <AuthCard title="Reset your password" footer={<Link className="text-accent" href="/login">Back to sign in</Link>}>
      {msg ? (
        <div className="space-y-3 text-sm">
          <p>{msg}</p>
          {devToken && (
            <p className="rounded-lg border border-accent/30 bg-accent/10 p-3">
              Development mode (no SMTP configured): <Link className="text-accent underline" href={`/reset-password?token=${devToken}`}>open the reset link</Link>
            </p>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email"><input className={inputCls} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <ErrorText error={error} />
          <Button variant="primary" className="w-full" loading={busy}>Send reset link</Button>
        </form>
      )}
    </AuthCard>
  );
}
