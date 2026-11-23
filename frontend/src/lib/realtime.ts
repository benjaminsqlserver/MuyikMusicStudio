"use client";
import { useEffect, useRef } from "react";
import { HubConnection, HubConnectionBuilder, LogLevel } from "@microsoft/signalr";
import { API_URL, getToken } from "./api";

export interface JobUpdate { jobId: string; projectId: string; jobType: string; status: string; progress: number; error?: string }

let connection: HubConnection | null = null;
let starting: Promise<void> | null = null;
const listeners = new Set<(u: JobUpdate) => void>();

function ensureConnection() {
  if (connection) return;
  connection = new HubConnectionBuilder()
    .withUrl(`${API_URL}/hubs/processing`, { accessTokenFactory: () => getToken() || "" })
    .withAutomaticReconnect()
    .configureLogging(LogLevel.Warning)
    .build();
  connection.on("jobUpdated", (u: JobUpdate) => listeners.forEach((l) => l(u)));
  starting = connection.start().catch((e) => { console.warn("SignalR connection failed", e); connection = null; });
}

/** Subscribes to real-time processing updates pushed by the backend over SignalR. */
export function useJobUpdates(handler: (u: JobUpdate) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!getToken()) return;
    ensureConnection();
    const l = (u: JobUpdate) => ref.current(u);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return starting;
}
