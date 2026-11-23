"use client";
import { createContext, useContext } from "react";
import { AudioFile, ChordsResponse, Job, LyricSegment, Lyrics, Me, ProjectDetail } from "@/lib/api";
import { MultitrackPlayer } from "@/lib/player";

export interface StudioCtx {
  me: Me;
  detail: ProjectDetail;
  reload: () => Promise<void>;
  player: MultitrackPlayer;
  time: number;
  duration: number;
  playing: boolean;
  mixIds: string[];
  setMixIds: (ids: string[]) => void;
  loop: { start: number; end: number } | null;
  setLoop: (l: { start: number; end: number } | null) => void;
  tempo: number;
  setTempo: (t: number) => void;
  chordShift: number;
  setChordShift: (n: number) => void;
  chords: ChordsResponse | null;
  lyrics: Lyrics | null;
  segments: LyricSegment[];
  reloadLyrics: () => Promise<void>;
  runJob: (jobType: string, audioFileId: string, parameters?: Record<string, unknown>) => Promise<Job>;
  fileName: (id: string) => string;
  file: (id: string) => AudioFile | undefined;
  original?: AudioFile;
}

export const StudioContext = createContext<StudioCtx | null>(null);
export function useStudio() {
  const c = useContext(StudioContext);
  if (!c) throw new Error("useStudio outside provider");
  return c;
}

export const CATEGORY_COLORS: Record<string, string> = {
  Original: "#f2b33d", Vocals: "#f0657a", LeadVocals: "#f0657a", BackingVocals: "#f59aa8", Drums: "#9b8cff", Bass: "#2fd3b5",
  Guitar: "#ffa94d", ElectricGuitar: "#ffa94d", AcousticGuitar: "#ffd08a", Piano: "#74c0fc", Keys: "#74c0fc", Other: "#a6adbb",
  Instrumental: "#63e6be", Mastered: "#ffd43b", Recording: "#ff8787", Processed: "#b197fc", Generated: "#e599f7",
  Mixdown: "#ffe066", Transformed: "#8ce99a", Strings: "#c0eb75", Brass: "#ffc078",
};

export function trackLabel(f: AudioFile) {
  if (f.audioCategory === "Original") return "Original mix";
  const m = / - (.+)\.[^.]+$/.exec(f.fileName);
  return m ? m[1] : f.audioCategory;
}
