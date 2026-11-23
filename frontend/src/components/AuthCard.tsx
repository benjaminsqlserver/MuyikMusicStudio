"use client";
import Link from "next/link";
import { ReactNode } from "react";
import { Logo } from "./ui";

export default function AuthCard({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="brand-gradient flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 md:p-8">
        <Link href="/" className="mb-6 inline-block"><Logo /></Link>
        <h1 className="mb-5 text-xl font-semibold">{title}</h1>
        {children}
        {footer && <div className="mt-6 text-center text-sm text-muted">{footer}</div>}
      </div>
    </div>
  );
}
