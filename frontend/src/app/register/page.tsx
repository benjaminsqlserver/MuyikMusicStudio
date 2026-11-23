"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import AuthCard from "@/components/AuthCard";
import { Button, ErrorText, Field, inputCls } from "@/components/ui";
import { useAuth } from "@/lib/auth";

export default function RegisterPage() {
  const { register } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState({ displayName: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await register(form.email, form.password, form.displayName); router.push("/dashboard"); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <AuthCard title="Create your studio" footer={<>Already have an account? <Link className="text-accent" href="/login">Sign in</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Display name"><input className={inputCls} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></Field>
        <Field label="Email"><input className={inputCls} type="email" autoComplete="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Password" hint="At least 8 characters with letters and numbers.">
          <input className={inputCls} type="password" autoComplete="new-password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <ErrorText error={error} />
        <Button variant="primary" className="w-full" loading={busy}>Create free account</Button>
      </form>
    </AuthCard>
  );
}
