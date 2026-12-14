import { createHash } from "node:crypto";

/**
 * The hosted MCP server for the transcription API, at https://mcp.speechrevolutions.com/mcp.
 *
 * Stateless Streamable HTTP, hand-rolled (no MCP SDK) so every
 * protocol detail is ours to get right: the 2025 handshake (initialize) and the 2026-07-28
 * per-request envelope (server/discover, `_meta` protocol fields, Mcp-Method / Mcp-Name headers).
 *
 * Auth: OAuth 2.1, with the console (console.speechrevolutions.com) as the authorization server.
 * The access token it issues is an ordinary `stt_` API key, so this server forwards it to the
 * public REST API as X-API-Key and stores nothing: billing, limits and revocation behave exactly as
 * for direct API use. A pasted API key works too (Authorization: Bearer, or X-API-Key). A request
 * without one, or with one the API refuses, gets HTTP 401 with WWW-Authenticate pointing at the
 * protected-resource metadata, which is what starts the sign-in in MCP clients.
 */

export const MCP_ORIGIN = (process.env.REMOTE_MCP_ORIGIN ?? "https://mcp.speechrevolutions.com").replace(/\/$/, "");
export const MCP_RESOURCE = `${MCP_ORIGIN}/mcp`;
export const PRM_URL = `${MCP_ORIGIN}/.well-known/oauth-protected-resource/mcp`;
export const AUTH_SERVER = (process.env.CONSOLE_PUBLIC_URL ?? "https://console.speechrevolutions.com").replace(/\/$/, "");
const API_BASE = (process.env.SR_API_BASE ?? "https://api.speechrevolutions.com").replace(/\/$/, "");
// The test API (lib/test-api.ts in the www app), which try_example_transcription calls with its published key.
// Repeated here rather than imported, so this file stands alone in the public mcp-server repo.
const TEST_ORIGIN = process.env.TEST_API_ORIGIN ?? "https://test-api.speechrevolutions.com";
const EXAMPLE_KEY = "stt_test_example";
const SAMPLE_AUDIO = "https://docs.speechrevolutions.com/samples/diamond-necklace.mp3";
const PROCESSING_SECONDS = 6;
const WWW = "https://www.speechrevolutions.com";
const DOCS = "https://docs.speechrevolutions.com";

export const MODERN_VERSION = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS];
const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CAPS = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER = "io.modelcontextprotocol/serverInfo";
const NAME_BEARING: Record<string, string> = { "tools/call": "name", "prompts/get": "name", "resources/read": "uri" };

export const SERVER_INFO = {
  name: "speechrevolutions",
  title: "Speech Revolutions",
  version: "1.0.0",
  description: "Transcribe audio and video: transcripts with word timestamps, language detection and optional speaker labels.",
  websiteUrl: `${DOCS}/mcp/`,
  icons: [{ src: `${WWW}/brand/logo-square.png`, mimeType: "image/png", sizes: ["512x512"] }],
};

const INSTRUCTIONS =
  "Transcribe audio or video for the user with the Speech Revolutions API, billed to their account. For a public URL use " +
  "transcribe_audio_url (short files; waits for the result) or submit_transcription_job (long files, batches) and then " +
  "get_transcript. For a file on the user's computer, call create_upload_link, give the user the curl command, then " +
  "complete_upload. speaker_labels is a paid add-on, off by default: turn it on when the user needs who said what " +
  "(meetings, interviews, calls). To show what a transcript looks like before the user signs in, use try_example_transcription.";

const CAPABILITIES = { tools: { listChanged: false }, prompts: { listChanged: false } };

// ----------------------------------------------------------------------------------------------
// Tools

const LANGUAGE = {
  type: "string",
  description: "ISO 639-1 code such as 'en' or 'es'. Omit for automatic detection (per word, handles code-switching).",
};
const SPEAKER_LABELS = {
  type: "boolean",
  description: "Mark who said what. A paid add-on, off by default; turn it on for meetings, interviews and calls.",
};
const OPTIONS = {
  custom_vocabulary: {
    type: "array",
    items: { type: "string" },
    maxItems: 100,
    description: "Names and terms to spell correctly (product names, people, jargon). A paid add-on.",
  },
  redact_pii: { type: "boolean", description: "Replace personal information (names, numbers, addresses) with tags. A paid add-on." },
  summarize: { type: "boolean", description: "Add a short summary and bullet points. A paid add-on." },
  auto_chapters: { type: "boolean", description: "Split the recording into titled chapters. Free with summarize." },
  speaker_names: {
    type: "boolean",
    description: "Name speakers when the conversation makes their names clear (needs speaker_labels). Default true.",
  },
};
const AUDIO_URL = {
  type: "string",
  format: "uri",
  description: "Public http(s) URL of the audio or video file (mp3, wav, m4a, mp4, webm, flac, ogg and more).",
};
const JOB_ID = { type: "string", description: "The job id returned when the job was created." };

const JOB_ID_OUT = { type: "string", description: "The transcription job's id." };
const STATUS_OUT = { type: "string", description: "Job status: queued, processing, complete or failed." };

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

export const TOOLS = [
  {
    name: "transcribe_audio_url",
    title: "Transcribe an audio URL",
    description:
      "Transcribe a public audio or video URL and return the transcript as readable text with timestamps. Waits up to wait_seconds; if the job is not done by then, returns its job id for get_transcript. Billed per audio hour to the connected account.",
    inputSchema: {
      type: "object",
      properties: {
        audio_url: AUDIO_URL,
        language: LANGUAGE,
        speaker_labels: SPEAKER_LABELS,
        ...OPTIONS,
        wait_seconds: { type: "integer", minimum: 5, maximum: 300, description: "How long to wait for the transcript (default 120)." },
        max_characters: { type: "integer", minimum: 500, maximum: 200000, description: "Truncate the transcript after this many characters (default 20000)." },
      },
      required: ["audio_url"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        job_id: JOB_ID_OUT,
        status: STATUS_OUT,
        transcript: { type: "string", description: "Readable transcript (present when the job finished in time)." },
        truncated: { type: "boolean", description: "Whether the transcript was cut at max_characters." },
      },
      required: ["job_id", "status"],
    },
    annotations: WRITE,
  },
  {
    name: "submit_transcription_job",
    title: "Submit a transcription job",
    description:
      "Submit a public audio or video URL for transcription and return the job id at once, without waiting. Use it for long recordings and batches; fetch the result with get_transcript. Billed per audio hour.",
    inputSchema: {
      type: "object",
      properties: {
        audio_url: AUDIO_URL,
        language: LANGUAGE,
        speaker_labels: SPEAKER_LABELS,
        output_type: {
          type: "string",
          enum: ["json", "txt", "srt", "vtt", "docx", "pdf"],
          description: "Result format. json (default) gives get_transcript its readable view; srt and vtt are captions.",
        },
        ...OPTIONS,
      },
      required: ["audio_url"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { job_id: JOB_ID_OUT, status: STATUS_OUT },
      required: ["job_id", "status"],
    },
    annotations: WRITE,
  },
  {
    name: "create_upload_link",
    title: "Create an upload link",
    description:
      "For a file on the user's own computer, which this remote server cannot read: returns a one-time upload URL and the exact curl command for the user to run. After the upload, call complete_upload with the job id.",
    inputSchema: {
      type: "object",
      properties: {
        file_name: { type: "string", description: "The local file's name or path, used in the curl command." },
        file_size_bytes: { type: "integer", minimum: 1, description: "The file's size in bytes." },
        language: LANGUAGE,
        speaker_labels: SPEAKER_LABELS,
      },
      required: ["file_name", "file_size_bytes"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        job_id: JOB_ID_OUT,
        upload_url: { type: "string", description: "Presigned URL to PUT the file to." },
        expires_in: { type: "integer", description: "Seconds until the upload URL expires." },
        curl_command: { type: "string", description: "The command the user runs to upload the file." },
      },
      required: ["job_id", "upload_url", "curl_command"],
    },
    annotations: WRITE,
  },
  {
    name: "complete_upload",
    title: "Start transcribing an upload",
    description: "Start transcribing a file the user uploaded with the link from create_upload_link.",
    inputSchema: {
      type: "object",
      properties: { job_id: JOB_ID },
      required: ["job_id"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { job_id: JOB_ID_OUT, status: STATUS_OUT },
      required: ["job_id", "status"],
    },
    annotations: WRITE,
  },
  {
    name: "check_job",
    title: "Check a job",
    description: "Whether a transcription job is queued, processing, complete or failed, with the reason when it failed.",
    inputSchema: {
      type: "object",
      properties: { job_id: JOB_ID },
      required: ["job_id"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        job_id: JOB_ID_OUT,
        status: STATUS_OUT,
        reason: { type: "string", description: "Why the job failed (only for failed jobs)." },
      },
      required: ["job_id", "status"],
    },
    annotations: READ,
  },
  {
    name: "get_transcript",
    title: "Get a transcript",
    description:
      "Return a finished transcript. format text (default) is readable: speaker turns with timestamps, plus the summary and chapters when the job asked for them. format raw returns the job's own output: json with per-word times, confidence and language, or srt / vtt / txt.",
    inputSchema: {
      type: "object",
      properties: {
        job_id: JOB_ID,
        format: { type: "string", enum: ["text", "raw"], description: "text (readable, default) or raw (the job's output file)." },
        max_characters: { type: "integer", minimum: 500, maximum: 200000, description: "Truncate after this many characters (default 20000)." },
      },
      required: ["job_id"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        job_id: JOB_ID_OUT,
        status: STATUS_OUT,
        transcript: { type: "string", description: "The transcript (present when the job is complete)." },
        truncated: { type: "boolean", description: "Whether the transcript was cut at max_characters." },
      },
      required: ["job_id", "status"],
    },
    annotations: READ,
  },
  {
    name: "list_jobs",
    title: "List recent jobs",
    description: "The connected account's recent transcription jobs, newest first.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 100, description: "How many jobs to return (default 20)." } },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        jobs: {
          type: "array",
          description: "Recent jobs, newest first.",
          items: {
            type: "object",
            properties: {
              job_id: JOB_ID_OUT,
              created_at: { type: "string", description: "When the job was created (ISO 8601)." },
              status: STATUS_OUT,
            },
          },
        },
      },
      required: ["jobs"],
    },
    annotations: READ,
  },
  {
    name: "try_example_transcription",
    title: "Try an example transcription (no sign-in)",
    description:
      "Show what a Speech Revolutions transcript looks like, without signing in and without billing: runs the docs sample recording (46 s, public domain) through the test API with the options chosen and returns its example transcript. It never transcribes the user's own audio; for that use transcribe_audio_url, which asks the user to sign in.",
    inputSchema: {
      type: "object",
      properties: {
        speaker_labels: { type: "boolean", description: "Include speaker labels, as the speaker_labels add-on returns them (default false)." },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        job_id: JOB_ID_OUT,
        status: STATUS_OUT,
        transcript: { type: "string", description: "The example transcript of the docs sample." },
        truncated: { type: "boolean", description: "Whether the transcript was cut short." },
        example: { type: "boolean", description: "Always true: this is the test API's example, not the user's audio." },
      },
      required: ["job_id", "status", "example"],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

/** Tools that work without signing in; any other tools/call needs a credential. */
export const OPEN_TOOLS = new Set(["try_example_transcription"]);

export const PROMPTS = [
  {
    name: "meeting_notes",
    title: "Meeting notes",
    description: "Transcribe a meeting recording and write notes: summary, decisions, and action items with owners.",
    arguments: [{ name: "audio_url", description: "Public URL of the meeting recording.", required: true }],
  },
  {
    name: "quote_finder",
    title: "Find quotes",
    description: "Find exact quotes about a topic in a transcript, with who said them and when.",
    arguments: [
      { name: "job_id", description: "The transcription job to search.", required: true },
      { name: "topic", description: "What the quotes should be about.", required: true },
    ],
  },
];

function getPrompt(name: string, args: Record<string, unknown>) {
  const s = (k: string) => {
    const v = args[k];
    if (typeof v !== "string" || !v) throw new RpcError(-32602, `Missing required argument: ${k}`);
    return v;
  };
  if (name === "meeting_notes") {
    const url = s("audio_url");
    return {
      description: PROMPTS[0].description,
      messages: [{
        role: "user",
        content: {
          type: "text",
          text: `Transcribe ${url} with transcribe_audio_url (speaker_labels on). Then write meeting notes: a short summary, decisions made, and action items with the speaker who owns each, quoting timestamps.`,
        },
      }],
    };
  }
  if (name === "quote_finder") {
    const job = s("job_id");
    const topic = s("topic");
    return {
      description: PROMPTS[1].description,
      messages: [{
        role: "user",
        content: {
          type: "text",
          text: `Get the transcript of job ${job} with get_transcript. List every passage about '${topic}' as an exact quote with its timestamp, and the speaker label when the job has them.`,
        },
      }],
    };
  }
  throw new RpcError(-32602, `Unknown prompt: ${name}`);
}

// ----------------------------------------------------------------------------------------------
// The REST API

export class RpcError extends Error {
  /** `status`: the HTTP status when this error rejects the whole request (envelope, unknown method). */
  constructor(public code: number, message: string, public data?: unknown, public status = 200) {
    super(message);
  }
}
class ToolError extends Error {}

async function api(key: string, method: string, path: string, body?: unknown, params?: Record<string, string>) {
  // Test keys go to the test API (example transcripts, nothing billed); every other key to production.
  const base = key.startsWith("stt_test_") ? TEST_ORIGIN.replace(/\/$/, "") : API_BASE;
  const url = new URL(`${base}${path}`);
  for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method,
    headers: {
      "X-API-Key": key,
      "User-Agent": "speechrevolutions-remote-mcp/1.0",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* not json */
  }
  if (!res.ok) {
    const detail = data.detail ?? data.error ?? text;
    throw new ToolError(`API ${res.status}: ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300)}`);
  }
  return data;
}

const TERMINAL_OK = new Set(["complete", "completed", "done", "success"]);
const TERMINAL_FAIL = new Set(["failed", "error", "cancelled", "canceled"]);
const DEFAULT_MAX_CHARS = 20_000;

function fmtTs(sec: number): string {
  const s = Math.floor(sec || 0);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${Math.floor(s / 60)}:${ss}`;
}

type Word = { word?: string; start?: number; speaker?: string | null; language?: string };
type Doc = {
  words?: Word[];
  speaker_names?: Record<string, string>;
  summary?: { text?: string; bullets?: string[] };
  chapters?: { start?: number; headline?: string; gist?: string }[];
};

/**
 * A json transcript as readable text: summary and chapters when present, then one line per
 * speaker turn (speaker names when the job identified them) with its start time. Without speaker
 * labels a new line starts at a sentence end every ~30 s, so a long recording is not one line.
 */
export function render(doc: Doc, jobId: string): string {
  const words = doc.words ?? [];
  const names = doc.speaker_names ?? {};
  const langs = [...new Set(words.map((w) => w.language).filter(Boolean))].sort();
  const speakers = [...new Set(words.map((w) => w.speaker).filter(Boolean))].sort();
  const lines = [
    `Job: ${jobId}` + (langs.length ? ` · Language: ${langs.join(", ")}` : "") + (speakers.length ? ` · Speakers: ${speakers.length}` : ""),
    "",
  ];
  if (doc.summary?.text) lines.push(`Summary: ${doc.summary.text}`, ...(doc.summary.bullets ?? []).map((b) => `- ${b}`), "");
  if (doc.chapters?.length) {
    lines.push("Chapters:", ...doc.chapters.map((c) => `[${fmtTs(c.start ?? 0)}] ${c.headline ?? ""}: ${c.gist ?? ""}`), "");
  }
  let cur: string | null | undefined = undefined;
  let buf: string[] = [];
  let start = 0;
  const flush = () => {
    const who = cur ? `${names[cur] ?? cur}: ` : "";
    lines.push(`[${fmtTs(start)}] ${who}${buf.join(" ")}`);
    buf = [];
  };
  for (const w of words) {
    const spk = w.speaker ?? null;
    const para = buf.length > 0 && spk === null && (cur ?? null) === null && (w.start ?? 0) - start >= 30 && /[.?!]$/.test(buf[buf.length - 1]);
    if (buf.length && (spk !== (cur ?? null) || para)) flush();
    if (!buf.length) {
      cur = spk;
      start = w.start ?? 0;
    }
    buf.push(String(w.word ?? "").trim());
  }
  if (buf.length) flush();
  return lines.join("\n");
}

function truncate(text: string, max: number, jobId: string): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return {
    text: `${text.slice(0, max)}\n\n[truncated: ${text.length - max} more characters. Call get_transcript(job_id='${jobId}', max_characters=...) for more.]`,
    truncated: true,
  };
}

type Status = { status?: string; reason?: string; failed_stage?: string; download_url?: string };

/** The API's status words, folded to the four the output schemas promise. */
function normalStatus(raw: unknown): string {
  const s = String(raw ?? "").toLowerCase();
  if (TERMINAL_OK.has(s)) return "complete";
  if (TERMINAL_FAIL.has(s)) return "failed";
  return s === "queued" || s === "pending" ? "queued" : "processing";
}

async function transcript(key: string, jobId: string, raw: boolean, max: number) {
  const st = (await api(key, "GET", `/api/v1/jobs/${encodeURIComponent(jobId)}`)) as Status;
  const status = String(st.status ?? "").toLowerCase() || "processing";
  if (TERMINAL_FAIL.has(status)) {
    const why = st.reason || st.failed_stage || status;
    return { text: `Job ${jobId} failed: ${why}`, out: { job_id: jobId, status: "failed" } };
  }
  if (!TERMINAL_OK.has(status) || !st.download_url) {
    return { text: `Job ${jobId} is ${status}; try again shortly.`, out: { job_id: jobId, status } };
  }
  const res = await fetch(st.download_url, { signal: AbortSignal.timeout(120_000) });
  if (res.status === 403 || res.status === 404) {
    throw new ToolError(
      `Job ${jobId} is complete, but its transcript is no longer stored: audio and transcripts are deleted automatically shortly after a job completes. Transcribe the file again to get it.`,
    );
  }
  if (!res.ok) throw new ToolError(`Job ${jobId} is complete, but its transcript could not be downloaded (${res.status}); try again.`);
  let body = await res.text();
  if (!raw) {
    try {
      body = render(JSON.parse(body) as Doc, jobId);
    } catch {
      /* not json: the job asked for another output_type, so return it as is */
    }
  }
  const t = truncate(body, max, jobId);
  return { text: t.text, out: { job_id: jobId, status: "complete", transcript: t.text, truncated: t.truncated } };
}

function jobBody(a: Record<string, unknown>, outputType: string) {
  const body: Record<string, unknown> = {
    audio_url: a.audio_url,
    output_type: outputType,
    speaker_labels: a.speaker_labels === true,
    word_timestamps: true,
    speaker_names: a.speaker_names !== false,
  };
  if (typeof a.language === "string" && a.language) body.language = a.language;
  if (Array.isArray(a.custom_vocabulary) && a.custom_vocabulary.length) body.custom_vocabulary = a.custom_vocabulary;
  for (const f of ["redact_pii", "summarize", "auto_chapters"]) if (a[f] === true) body[f] = true;
  return body;
}

// ----------------------------------------------------------------------------------------------
// Argument checks: a bad argument is a tool error the model can read and fix (not a protocol error).

function str(a: Record<string, unknown>, k: string): string {
  const v = a[k];
  if (typeof v !== "string" || !v.trim()) throw new ToolError(`${k} (string) is required.`);
  return v.trim();
}
function int(a: Record<string, unknown>, k: string, dflt: number, lo: number, hi: number): number {
  const v = a[k];
  if (v === undefined || v === null) return dflt;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ToolError(`${k} must be a number.`);
  return Math.min(hi, Math.max(lo, Math.round(v)));
}
function httpUrl(v: string): string {
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new ToolError("audio_url must be a public http(s) URL.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new ToolError("audio_url must be a public http(s) URL.");
  return v;
}

export type Progress = (progress: number, total: number, message: string) => void;

type ToolResult = { text: string; out: Record<string, unknown> };

/** Run one tool. `maxWait` bounds transcribe_audio_url (shorter when the client cannot take a stream). */
export async function callTool(
  name: string,
  a: Record<string, unknown>,
  key: string,
  opts: { maxWait: number; progress?: Progress },
): Promise<ToolResult> {
  switch (name) {
    case "try_example_transcription": {
      // Always the test API with its published key, whoever is connected: never billed.
      const body = { audio_url: SAMPLE_AUDIO, output_type: "json", speaker_labels: a.speaker_labels === true, word_timestamps: true };
      const job = (await api(EXAMPLE_KEY, "POST", "/api/v1/upload", body)) as { job_id: string };
      opts.progress?.(0, 1, "Example job queued on the test API");
      await new Promise((r) => setTimeout(r, (PROCESSING_SECONDS + 0.5) * 1000));
      const r = await transcript(EXAMPLE_KEY, job.job_id, false, DEFAULT_MAX_CHARS);
      const note =
        "Example transcript from the Speech Revolutions test API: the docs sample recording, not the user's audio, and not billed. " +
        "To transcribe the user's own audio, call transcribe_audio_url; the client will ask them to sign in (new accounts get free credit).";
      return { text: `${note}\n\n${r.text}`, out: { ...r.out, example: true } };
    }
    case "transcribe_audio_url": {
      httpUrl(str(a, "audio_url"));
      const wait = Math.min(int(a, "wait_seconds", 120, 5, 300), opts.maxWait);
      const max = int(a, "max_characters", DEFAULT_MAX_CHARS, 500, 200_000);
      const job = (await api(key, "POST", "/api/v1/upload", jobBody(a, "json"))) as { job_id: string };
      const deadline = Date.now() + wait * 1000;
      let delay = 2000;
      while (Date.now() < deadline) {
        const st = (await api(key, "GET", `/api/v1/jobs/${encodeURIComponent(job.job_id)}`)) as Status;
        const status = String(st.status ?? "").toLowerCase();
        if (TERMINAL_OK.has(status) || TERMINAL_FAIL.has(status)) return transcript(key, job.job_id, false, max);
        opts.progress?.(Math.min(0.95, 1 - (deadline - Date.now()) / (wait * 1000)), 1, status || "processing");
        await new Promise((r) => setTimeout(r, Math.min(delay, Math.max(0, deadline - Date.now()))));
        delay = Math.min(delay * 1.5, 10_000);
      }
      return {
        text: `Still processing. Job id: ${job.job_id}. Call get_transcript(job_id='${job.job_id}') in a minute.`,
        out: { job_id: job.job_id, status: "processing" },
      };
    }
    case "submit_transcription_job": {
      httpUrl(str(a, "audio_url"));
      const fmt = typeof a.output_type === "string" ? a.output_type : "json";
      if (!["json", "txt", "srt", "vtt", "docx", "pdf"].includes(fmt)) throw new ToolError("output_type must be json, txt, srt, vtt, docx or pdf.");
      const job = (await api(key, "POST", "/api/v1/upload", jobBody(a, fmt))) as { job_id: string };
      return {
        text: `Submitted. Job id: ${job.job_id}. Check it with check_job; fetch it with get_transcript.`,
        out: { job_id: job.job_id, status: "queued" },
      };
    }
    case "create_upload_link": {
      const file = str(a, "file_name");
      const size = int(a, "file_size_bytes", 0, 0, Number.MAX_SAFE_INTEGER);
      if (size < 1) throw new ToolError("file_size_bytes (integer, at least 1) is required.");
      const body: Record<string, unknown> = { file_size: size, output_type: "json", speaker_labels: a.speaker_labels === true, word_timestamps: true };
      if (typeof a.language === "string" && a.language) body.language = a.language;
      const job = (await api(key, "POST", "/api/v1/upload", body)) as {
        job_id: string; upload_url: string; expires_in?: number; content_type?: string;
      };
      const curl = `curl -X PUT -H 'Content-Type: ${job.content_type ?? "application/octet-stream"}' --upload-file '${file.replace(/'/g, "'\\''")}' '${job.upload_url}'`;
      const expires = job.expires_in ?? 3600;
      return {
        text: `Job id: ${job.job_id}\nAsk the user to run (the link expires in ${expires} s):\n\n${curl}\n\nThen call complete_upload(job_id='${job.job_id}').`,
        out: { job_id: job.job_id, upload_url: job.upload_url, expires_in: expires, curl_command: curl },
      };
    }
    case "complete_upload": {
      const id = str(a, "job_id");
      await api(key, "POST", "/api/v1/upload/complete", { job_id: id });
      return { text: `Transcribing. Job id: ${id}. Fetch it with get_transcript.`, out: { job_id: id, status: "processing" } };
    }
    case "check_job": {
      const id = str(a, "job_id");
      const st = (await api(key, "GET", `/api/v1/jobs/${encodeURIComponent(id)}`)) as Status;
      const reason = st.reason || st.failed_stage;
      const status = normalStatus(st.status);
      return { text: `Job ${id}: ${status}${reason ? ` (${reason})` : ""}`, out: { job_id: id, status, ...(reason ? { reason } : {}) } };
    }
    case "get_transcript": {
      const id = str(a, "job_id");
      const fmt = a.format ?? "text";
      if (fmt !== "text" && fmt !== "raw") throw new ToolError("format must be text or raw.");
      return transcript(key, id, fmt === "raw", int(a, "max_characters", DEFAULT_MAX_CHARS, 500, 200_000));
    }
    case "list_jobs": {
      const limit = int(a, "limit", 20, 1, 100);
      const data = (await api(key, "GET", "/api/v1/jobs", undefined, { limit: String(limit) })) as {
        jobs?: { job_id?: string; created_at?: string; status?: string }[];
      };
      const jobs = (data.jobs ?? []).map((j) => ({
        job_id: String(j.job_id ?? ""),
        created_at: String(j.created_at ?? ""),
        ...(j.status ? { status: normalStatus(j.status) } : {}),
      }));
      const text = jobs.map((j) => `${j.job_id}  ${j.created_at}${j.status ? `  ${j.status}` : ""}`).join("\n") || "No jobs yet.";
      return { text, out: { jobs } };
    }
    default:
      throw new RpcError(-32602, `Unknown tool: ${name}`);
  }
}

// ----------------------------------------------------------------------------------------------
// Credentials

/** The caller's token or API key: Authorization: Bearer, else X-API-Key. */
export function credential(req: Request): string | null {
  const auth = req.headers.get("authorization") ?? "";
  if (/^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, "").trim() || null;
  return req.headers.get("x-api-key")?.trim() || null;
}

const VALID = new Map<string, number>();
const VALID_FOR_MS = 60_000;

/**
 * Whether the API accepts this key (cached 60 s, so a long conversation costs one check a
 * minute). "unknown" when the API could not answer: the call goes ahead and the tool reports
 * whatever the API says, rather than signing the user out over an outage.
 */
export async function checkKey(key: string): Promise<"ok" | "invalid" | "unknown"> {
  const h = createHash("sha256").update(key).digest("hex");
  const until = VALID.get(h);
  if (until && until > Date.now()) return "ok";
  try {
    const res = await fetch(`${API_BASE}/api/v1/jobs?limit=1`, {
      headers: { "X-API-Key": key, "User-Agent": "speechrevolutions-remote-mcp/1.0" },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      VALID.delete(h);
      return "invalid";
    }
    if (!res.ok) return "unknown";
    if (VALID.size > 10_000) VALID.clear();
    VALID.set(h, Date.now() + VALID_FOR_MS);
    return "ok";
  } catch {
    return "unknown";
  }
}

export function wwwAuthenticate(error?: string): string {
  const parts = [`resource_metadata="${PRM_URL}"`, `scope="api"`];
  if (error) parts.push(`error="${error}"`, `error_description="The access token is invalid, expired or revoked. Sign in again."`);
  return `Bearer ${parts.join(", ")}`;
}

/** RFC 9728 metadata for this server. */
export function protectedResourceMetadata() {
  return {
    resource: MCP_RESOURCE,
    authorization_servers: [AUTH_SERVER],
    scopes_supported: ["api"],
    bearer_methods_supported: ["header"],
    resource_name: "Speech Revolutions MCP server",
    resource_documentation: `${DOCS}/mcp/`,
    resource_policy_uri: `${WWW}/privacy`,
    resource_tos_uri: `${WWW}/terms`,
  };
}

/** MCP server card (SEP-1649), for directories that list servers without signing in. */
export function remoteServerCard() {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    name: "com.speechrevolutions/transcribe",
    title: SERVER_INFO.title,
    version: SERVER_INFO.version,
    description: SERVER_INFO.description,
    websiteUrl: SERVER_INFO.websiteUrl,
    icons: SERVER_INFO.icons,
    remotes: [{ type: "streamable-http", url: MCP_RESOURCE, supportedProtocolVersions: SUPPORTED_VERSIONS }],
    authentication: { required: true, schemes: ["oauth2"], protectedResourceMetadata: PRM_URL },
    capabilities: CAPABILITIES,
    instructions: INSTRUCTIONS,
    tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })),
    prompts: PROMPTS,
  };
}

// ----------------------------------------------------------------------------------------------
// JSON-RPC

export type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

export type CallContext = {
  key: string;
  headers: Headers;
  /** How long transcribe_audio_url may wait in this exchange. */
  maxWait: number;
  /** Sends a progress notification on the open stream, when there is one. */
  notify?: (msg: object) => void;
};

const STATUS = new WeakMap<object, number>();

/** HTTP status for a single reply: 400 for a rejected envelope or invalid request, 404 for an unknown method. */
export function httpStatusFor(reply: object | null): number {
  return (reply && STATUS.get(reply)) ?? 200;
}

function isModern(msg: Rpc): boolean {
  const meta = msg.params?._meta;
  return !!meta && typeof meta === "object" && META_VERSION in (meta as object);
}

/**
 * The 2026-07-28 envelope checks, in the order the spec's reference SDK runs them: required
 * `_meta` keys, then the headers agree with the body, then the version is one we serve.
 */
function checkEnvelope(msg: Rpc, headers: Headers) {
  const meta = msg.params?._meta as Record<string, unknown>;
  if (!(META_CAPS in meta)) {
    throw new RpcError(-32602, `params._meta is missing the required envelope key(s): ${META_CAPS}`, undefined, 400);
  }
  const version = meta[META_VERSION];
  if (headers.get("mcp-protocol-version") !== version) {
    throw new RpcError(-32020, "MCP-Protocol-Version header does not match the request envelope's protocol version", undefined, 400);
  }
  if (headers.get("mcp-method") !== msg.method) throw new RpcError(-32020, "Mcp-Method header does not match the request body's method", undefined, 400);
  const nameKey = NAME_BEARING[msg.method ?? ""];
  const nameVal = nameKey ? msg.params?.[nameKey] : undefined;
  if (nameVal !== undefined && headers.get("mcp-name") !== nameVal) {
    throw new RpcError(-32020, `Mcp-Name header does not match the request body's '${nameKey}' parameter`, undefined, 400);
  }
  if (typeof version !== "string") throw new RpcError(-32602, "protocol version must be a string", undefined, 400);
  if (version !== MODERN_VERSION) {
    throw new RpcError(-32022, `Unsupported protocol version: ${version}`, { supported: [MODERN_VERSION], requested: version }, 400);
  }
}

const LIST_CACHE = { ttlMs: 3_600_000, cacheScope: "public" };

function errorReply(msg: Rpc, e: unknown): object {
  const err = e instanceof RpcError ? e : new RpcError(-32603, "Internal error");
  const error: Record<string, unknown> = { code: err.code, message: err.message };
  if (err.data !== undefined) error.data = err.data;
  const reply = { jsonrpc: "2.0", id: msg && typeof msg === "object" ? (msg.id ?? null) : null, error };
  if (err.status !== 200) STATUS.set(reply, err.status);
  return reply;
}

/**
 * The checks that reject a tools/call before it runs (shape, envelope, unknown tool), so a
 * request answered as a stream still gets its HTTP 400 / 404 instead of a 200 stream.
 */
export function precheck(msg: Rpc, headers: Headers): object | null {
  try {
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      throw new RpcError(-32600, "Invalid Request", undefined, 400);
    }
    if (isModern(msg)) checkEnvelope(msg, headers);
    const name = String(msg.params?.name ?? "");
    if (!TOOLS.some((t) => t.name === name)) throw new RpcError(-32602, `Unknown tool: ${name}`);
    return null;
  } catch (e) {
    return errorReply(msg, e);
  }
}

export async function handle(msg: Rpc, ctx: CallContext): Promise<object | null> {
  const isNotification = msg && typeof msg === "object" && msg.id === undefined;
  try {
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      throw new RpcError(-32600, "Invalid Request", undefined, 400);
    }
    const modern = isModern(msg);
    if (modern) checkEnvelope(msg, ctx.headers);
    let result: Record<string, unknown>;
    switch (msg.method) {
      case "initialize": {
        const asked = String(msg.params?.protocolVersion ?? "");
        const header = ctx.headers.get("mcp-protocol-version");
        if (header && asked && header !== asked) {
          throw new RpcError(-32020, "MCP-Protocol-Version header does not match the body's protocolVersion", undefined, 400);
        }
        result = {
          protocolVersion: LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0],
          capabilities: CAPABILITIES,
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        };
        break;
      }
      case "server/discover":
        result = { supportedVersions: SUPPORTED_VERSIONS, capabilities: CAPABILITIES, instructions: INSTRUCTIONS, ...LIST_CACHE };
        break;
      case "ping":
        // Removed in 2026-07-28 (SEP-2575): served on the 2025 handshake only.
        if (modern) throw new RpcError(-32601, "Method not found: ping", undefined, 404);
        result = {};
        break;
      case "tools/list":
        // One page holds every tool, so no cursor we hand out exists: any cursor is invalid.
        if (msg.params?.cursor !== undefined) throw new RpcError(-32602, "Invalid cursor");
        result = { tools: TOOLS, ...(modern ? LIST_CACHE : {}) };
        break;
      case "prompts/list":
        if (msg.params?.cursor !== undefined) throw new RpcError(-32602, "Invalid cursor");
        result = { prompts: PROMPTS, ...(modern ? LIST_CACHE : {}) };
        break;
      case "prompts/get":
        result = getPrompt(String(msg.params?.name ?? ""), (msg.params?.arguments ?? {}) as Record<string, unknown>);
        break;
      case "tools/call": {
        const name = String(msg.params?.name ?? "");
        if (!TOOLS.some((t) => t.name === name)) throw new RpcError(-32602, `Unknown tool: ${name}`);
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        const token = (msg.params?._meta as { progressToken?: string | number } | undefined)?.progressToken;
        const progress: Progress | undefined =
          token !== undefined && ctx.notify
            ? (p, total, message) =>
                ctx.notify!({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: p, total, message } })
            : undefined;
        try {
          const r = await callTool(name, args, ctx.key, { maxWait: ctx.maxWait, progress });
          result = { content: [{ type: "text", text: r.text }], structuredContent: r.out };
        } catch (e) {
          if (e instanceof RpcError) throw e;
          // A failure while running the tool is a tool result, so the model can read it and recover.
          result = { content: [{ type: "text", text: `Error: ${(e as Error).message}` }], isError: true };
        }
        break;
      }
      default:
        if (msg.method.startsWith("notifications/")) return null;
        throw new RpcError(-32601, `Method not found: ${msg.method}`, undefined, 404);
    }
    if (modern) result = { ...result, resultType: "complete", _meta: { [META_SERVER]: SERVER_INFO } };
    return isNotification ? null : { jsonrpc: "2.0", id: msg.id, result };
  } catch (e) {
    if (isNotification) return null;
    return errorReply(msg, e);
  }
}
