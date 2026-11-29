export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:5080").replace(/\/$/, "");
const TOKEN_KEY = "mms.token";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
export function setToken(token: string | null) {
  try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) { headers.set("Content-Type", "application/json"); body = JSON.stringify(init.json); }
  const res = await fetch(`${API_URL}${path}`, { ...init, headers, body });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = undefined;
  try { data = text ? JSON.parse(text) : undefined; } catch { data = text; }
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth/")) {
      setToken(null);
      window.location.href = "/login";
    }
    const msg = (data as { error?: string; title?: string })?.error || (data as { title?: string })?.title || `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

/** URL usable in <audio src> / WaveSurfer: the backend accepts the JWT as a query parameter on stream/download only. */
export function audioUrl(audioFileId: string, kind: "stream" | "download" = "stream") {
  return `${API_URL}/api/audio/${audioFileId}/${kind}?access_token=${encodeURIComponent(getToken() || "")}`;
}

export async function downloadFile(path: string, fallbackName: string) {
  const res = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({})))?.error || "Download failed");
  await saveBlob(res, fallbackName);
}

/** POSTs JSON and saves the file the API sends back (e.g. a generated Word document). */
export async function downloadPost(path: string, json: unknown, fallbackName: string) {
  const res = await fetch(`${API_URL}${path}`, { method: "POST", headers: { Authorization: `Bearer ${getToken()}`, "Content-Type": "application/json" }, body: JSON.stringify(json) });
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({})))?.error || "Download failed");
  await saveBlob(res, fallbackName);
}

async function saveBlob(res: Response, fallbackName: string) {
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") || "";
  const m = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1] || m[2]) : fallbackName;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ------------------------------------------------------------------ types

export interface Plan {
  subscriptionPlanId: number; code: string; name: string; description: string; monthlyPrice: number; currency: string;
  maxUploadsPerMonth: number; maxProjects: number; maxStorageMb: number; maxFileSizeMb: number; maxProcessingMinutesPerMonth: number;
  stemSeparationLevel: number; advancedChords: boolean; lyricsTranscription: boolean; mastering: boolean; voiceStudio: boolean;
  batchProcessing: boolean; priorityProcessing: boolean; fullPracticeStudio: boolean; maxExportQuality: string; isActive: boolean; sortOrder: number;
}
export interface Me {
  userId: string; email: string; role: "User" | "Admin"; displayName?: string; voiceConsentAt?: string;
  plan: Pick<Plan, "code" | "name" | "stemSeparationLevel" | "advancedChords" | "lyricsTranscription" | "mastering" | "voiceStudio" | "batchProcessing" | "fullPracticeStudio" | "maxExportQuality" | "maxFileSizeMb">;
}
export interface ProjectSummary {
  projectId: string; title: string; artist?: string; bpm?: number; keyName?: string; timeSignature?: string; durationSeconds?: number;
  createdAt: string; updatedAt: string; originalAudioFileId?: string; stemCount: number; storageBytes: number;
  versions?: { audioFileId: string; semitones: number; keyName: string }[];
}
export interface AudioFile {
  audioFileId: string; projectId: string; fileName: string; fileExtension: string; mimeType: string; fileSizeBytes: number;
  durationSeconds?: number; sampleRate?: number; bitDepth?: number; bitRate?: number; numberOfChannels?: number;
  audioCategory: string; processingStatus: string; sourceAudioFileId?: string; createdAt: string;
}
export interface Stem { stemId: string; audioFileId: string; sourceAudioFileId: string; stemType: string; engine: string; createdAt: string }
export interface Job {
  jobId: string; projectId: string; inputAudioFileId: string; jobType: string; status: string; progress: number;
  errorMessage?: string; resultJson?: string; parametersJson: string; createdAt: string; completedAt?: string; attempts: number;
}
export interface MusicalKey { keyName: string; tonic: string; mode: string; confidence: number; bpm?: number; timeSignature?: string; alternativesJson?: string }
export interface ProjectDetail {
  project: ProjectSummary & { description?: string };
  files: AudioFile[]; stems: Stem[]; key?: MusicalKey; jobs: Job[];
}
export interface Chord { detectedChordId: number; startSeconds: number; endSeconds: number; chordName: string; root: string; quality: string; bass?: string; confidence: number }
export interface ChordsResponse {
  key?: MusicalKey; chords: Chord[];
  progression: { uniqueChords: string[]; mainProgression?: string; mainProgressionCount: number; romanNumerals?: Record<string, string | null>; extendedHarmonyCount: number };
}
export interface PlayedNote { start: number; end: number; midi: number; velocity: number }
export interface SongNotes { keys: PlayedNote[]; bass: PlayedNote[]; beats: number[] }
export interface NotesResponse { noteTranscriptionId: string; audioFileId: string; engine: string; createdAt: string; notes: SongNotes; bassAudioFileId?: string; keysAudioFileId?: string }
/** The song in another key: same project, its own audio, key, chords and played notes. */
export interface SongVersion { songVersionId: string; audioFileId: string; semitones: number; keyName: string; createdAt: string; hasNotes: boolean }
export interface SongVersions {
  original: { audioFileId: string; keyName?: string; hasNotes: boolean } | null;
  versions: SongVersion[];
  jobs: { jobId: string; status: string; progress: number; errorMessage?: string; parametersJson: string; createdAt: string }[];
}
export interface LyricWord { start: number; end: number; word: string }
export interface LyricSegment { start: number; end: number; text: string; words?: LyricWord[] }
export interface Lyrics { lyricsTranscriptionId: string; text: string; segmentsJson: string; language: string; engine: string; isEdited: boolean; updatedAt: string }
export interface SavedLoop { savedLoopId: string; name: string; startSeconds: number; endSeconds: number; tempoPercent: number }
export interface MasteringProject {
  masteringProjectId: string; inputAudioFileId: string; outputAudioFileId?: string; preset: string; exportFormat: string;
  status: string; integratedLufs?: number; truePeakDb?: number; createdAt: string; jobId?: string;
}
export interface Usage { plan: Plan; usage: { period: string; uploadsThisMonth: number; projects: number; storageBytes: number; processingSecondsThisMonth: number } }

export function formatBytes(n: number) {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}
export function formatTime(s: number | undefined | null) {
  if (s == null || !isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}
