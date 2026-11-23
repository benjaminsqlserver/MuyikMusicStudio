import { api, ApiError, AudioFile } from "./api";

export interface UploadResult { file: AudioFile; analysisJobId?: string }

/**
 * Chunked upload: the backend appends every chunk directly to AudioFiles.AudioData in SQL Server.
 * Retries transient failures and resumes from the server's expected offset after a mismatch.
 */
export async function uploadAudio(
  projectId: string,
  file: Blob,
  fileName: string,
  onProgress?: (fraction: number) => void,
  category: "Original" | "Recording" = "Original",
): Promise<UploadResult> {
  const init = await api<{ audioFileId: string; chunkSize: number }>("/api/uploads", {
    method: "POST",
    json: { projectId, fileName, sizeBytes: file.size, category },
  });
  let offset = 0;
  let failures = 0;
  while (offset < file.size) {
    const chunk = file.slice(offset, offset + init.chunkSize);
    try {
      const r = await api<{ received: number }>(`/api/uploads/${init.audioFileId}/chunks?offset=${offset}`, {
        method: "PUT",
        body: chunk,
        headers: { "Content-Type": "application/octet-stream" },
      });
      offset = r.received;
      failures = 0;
      onProgress?.(offset / file.size);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && typeof (e.body as { expectedOffset?: number })?.expectedOffset === "number") {
        offset = (e.body as { expectedOffset: number }).expectedOffset;
        continue;
      }
      if (e instanceof ApiError && e.status < 500) throw e;
      if (++failures > 5) throw e;
      await new Promise((r) => setTimeout(r, 1000 * failures));
    }
  }
  return api<UploadResult>(`/api/uploads/${init.audioFileId}/complete`, { method: "POST" });
}
