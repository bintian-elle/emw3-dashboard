import type { LocalizedText } from "./script-lab-project";
import type { SampleScript, SampleStoryboard } from "./script-lab-sample-batch";
import type { ComplianceReport } from "./script-lab-compliance";

export type VideoMode = "script" | "storyboard";
export type VideoJob = {
  id: string;
  batch_id: string;
  mode: VideoMode;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  can_cancel?: boolean;
  is_mine?: boolean;
  stage: string;
  provider?: "grok" | "chatgpt" | null;
  recent_events: { at: string; stage: string; processed: number; item_no?: number; reason?: string }[];
  issues: { code: string; count: number }[];
  requested_name: string;
  submitted_at: string;
  started_at: string | null;
  finished_at: string | null;
  total: number;
  processed: number;
  generated_count: number;
  queue_position: number;
  error_code: string | null;
  combination: LocalizedText;
  first_script_id: string | null;
  source_batch_id: string | null;
  storyboard_script_ids: string[];
};

export type CandidateDeletion = { removed: string[]; remaining: number; first_script_id: string | null };

export type VideoHistoryEntry = Pick<VideoJob, "id" | "batch_id" | "status" | "submitted_at" | "generated_count" | "first_script_id">;

export type ScriptTrendAttribution = { title: string; url: string; reason: string };
export type GeneratedScript = SampleScript & { revision: string; rationale: SampleStoryboard["logic"]; trend_references_used?: ScriptTrendAttribution[]; compliance?: ComplianceReport; compliance_failed?: boolean };
export type GeneratedStoryboard = {
  storage_batch_id?: string;
  id: string;
  script_id: string;
  script_revision: string;
  revision: string;
  storyboard: SampleStoryboard;
  compliance?: ComplianceReport;
  compliance_failed?: boolean;
  compliance_in_script?: boolean;
};
export type VideoBatch = VideoJob & { can_delete?: boolean; scripts: GeneratedScript[]; storyboards: GeneratedStoryboard[] };

export const videoIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
