import { createHash } from "node:crypto";
import { existsSync, readdirSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { type HistoryBuilder, inWrappedYear } from "../builder.ts";
import { readMaybeZstdText, walkFiles } from "../utils.ts";

// Only the format adapters see raw records. No transcript text or local path is exported.
type Row = Record<string, any>;
function parse(line: string): Row | undefined {
  try {
    const x = JSON.parse(line);
    if (x && typeof x === "object" && !Array.isArray(x)) return x;
  } catch { /* truncated journal entry */ }
}
function* lines(file: string) {
  for (const line of (readMaybeZstdText(file) ?? "").split("\n")) {
    const row = parse(line);
    if (row) yield row;
  }
}
function time(v: unknown): number {
  return typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
}
function text(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (!Array.isArray(v)) return "";
  return v.map(part => typeof part === "string" ? part : part?.text ?? "").join("\n").trim();
}
function hash(s: string) {
  return createHash("sha256").update(s).digest("hex").slice(0, 24);
}
function directories(path: string) {
  try { return readdirSync(path, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => join(path, e.name)); }
  catch { return []; }
}
async function database(path: string, warnings: string[], label: string, read: (db: import("node:sqlite").DatabaseSync) => void) {
  if (!existsSync(path) || !lstatSync(path).isFile()) return;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path, { readOnly: true });
    try { read(db); } finally { db.close(); }
  } catch { warnings.push(label + " activity could not be read."); }
}

interface Input { at: number; body: string; id?: string; model?: string; end?: number }
type Emit = (driver: string, session: string, input: Input) => void;

// Bind answers only until the next user input or explicit turn boundary.
class Dialogue {
  private input?: Input;
  private readonly emit: Emit;
  private readonly driver: string;
  private readonly id: string;
  constructor(emit: Emit, driver: string, id: string) {
    this.emit = emit;
    this.driver = driver;
    this.id = id;
  }
  user(at: number, body: unknown, id?: string) {
    this.finish();
    const value = text(body);
    if (value && inWrappedYear(at)) this.input = { at, body: value, id };
  }
  reply(at: number, model?: string) {
    const p = this.input;
    if (!p || !(at >= p.at)) return;
    if (typeof model === "string" && model) p.model ??= model;
    p.end = at;
  }
  finish(end?: number) {
    if (!this.input) return;
    if (end && end > this.input.at) this.input.end = end;
    this.emit(this.driver, this.id, this.input);
    this.input = undefined;
  }
}

function deepseek(home: string, emit: Emit) {
  const root = process.env.DSH_HOME || join(home, ".dsh");
  for (const f of walkFiles([join(root, "sessions")], n => /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/.test(n))) {
    let chat: Dialogue | undefined;
    let seedLength = 0;
    for (const x of lines(f)) {
      const d = x.data;
      if (x.type === "session") {
        if (x.delegationDepth > 0 || !x.id) break;
        chat = new Dialogue(emit, "dsh", x.id);
        seedLength = Number(x.seedLength ?? 0);
      }
      if (!chat || x.seq < seedLength) continue;
      if (x.type === "user/message" && d?.source?.kind === "user") chat.user(time(x.time), d.content, d.id);
      if (x.type === "assistant/message") {
        const src = d?.message?.source;
        chat.reply(time(x.time), src?.replayState?.response?.responseModel || src?.model);
      }
      if (x.type === "turn/end") chat.finish(time(x.time));
    }
    chat?.finish();
  }
}

async function aside(home: string, emit: Emit, builder: HistoryBuilder, warnings: string[]) {
  for (const account of directories(join(home, ".aside/u"))) {
    for (const dir of directories(join(account, "sessions"))) {
      const file = join(dir, "messages.jsonl");
      if (!existsSync(file) || !lstatSync(file).isFile()) continue;
      const chat = new Dialogue(emit, "aside", basename(dir));
      for (const x of lines(file)) {
        if (x.role === "user") chat.user(time(x.timestamp), x.content, x.metadata?.steeringMessageId);
        if (x.role === "assistant") chat.reply(time(x.completedAt ?? x.timestamp), x.model);
        if (x.role === "turn-lifecycle" && x.event === "finished") chat.finish(time(x.timestamp));
      }
      chat.finish();
    }
    await database(join(account, "bayside.sqlite"), warnings, "Aside", db => {
      const children = new Map<string, {parent: string; at: number; model?: string}>();
      for (const row of db.prepare("SELECT session, at, body FROM bayside_events WHERE kind='childStart' ORDER BY at").iterate()) {
        const id = parse(String(row.body))?.childId;
        if (id && !children.has(id)) children.set(id, {parent: String(row.session), at: Number(row.at)});
      }
      let current = "", chat: Dialogue | undefined;
      const rows = db.prepare("SELECT session,at,body,kind FROM bayside_events WHERE kind IN ('input','message','turnEnd') ORDER BY session,seq");
      for (const row of rows.iterate()) {
        const id = String(row.session), at = Number(row.at);
        const x = parse(String(row.body)), msg = x?.message;
        const child = children.get(id);
        if (child) {
          if (msg?.role === "assistant") child.model ??= msg.model;
          continue;
        }
        if (id !== current) { chat?.finish(); chat = new Dialogue(emit, "aside", id); current = id; }
        if (row.kind === "input" && msg?.role === "user") chat?.user(at, msg.content, x?.requestId);
        if (row.kind === "message" && msg?.role === "assistant") chat?.reply(at, msg.model);
        if (row.kind === "turnEnd") chat?.finish(at);
      }
      chat?.finish();
      for (const [id, x] of children) builder.addDelegation("aside", hash(x.parent), hash(id), x.at, x.model);
    });
  }
}

const piRoots = {
  pi: ".pi/agent/sessions",
  omp: ".omp/agent/sessions",
  kimchi: ".config/kimchi/harness/sessions",
  senpi: ".senpi/agent/sessions",
  "prime-agent": ".prime/agent/sessions",
  openclaw: ".openclaw/agents",
};

function piTranscripts(home: string, emit: Emit) {
  for (const [driver, root] of Object.entries(piRoots)) {
    for (const file of walkFiles([join(home, root)], n => n.endsWith(".jsonl"))) {
      if (driver === "openclaw" && basename(dirname(file)) !== "sessions") continue;
      let chat: Dialogue | undefined;
      for (const x of lines(file)) {
        if (x.type === "session" && x.id) chat = new Dialogue(emit, driver, x.id);
        if (x.type !== "message" || !x.message) continue;
        chat ??= new Dialogue(emit, driver, basename(file, ".jsonl"));
        const at = time(x.timestamp ?? x.message.timestamp);
        if (x.message.role === "user") chat.user(at, x.message.content, x.id);
        if (x.message.role === "assistant") chat.reply(at, x.message.model);
      }
      chat?.finish();
    }
  }
}

function gemini(home: string, emit: Emit) {
  const root = join(process.env.GEMINI_CLI_HOME || join(home, ".gemini"), "tmp");
  for (const file of walkFiles([root], n => /^session-.*\.jsonl?$/.test(n))) {
    if (basename(dirname(file)) !== "chats") continue;
    const snapshot = file.endsWith(".json") ? parse(readMaybeZstdText(file) ?? "") : undefined;
    const messages = snapshot ? snapshot.messages : lines(file);
    if (snapshot && !Array.isArray(messages)) continue;
    const chat = new Dialogue(emit, "gemini", snapshot?.sessionId || basename(file).replace(/\.jsonl?$/, ""));
    for (const row of messages) {
      if (row?.type === "user") chat.user(time(row.timestamp), row.content, row.id);
      if (row?.type === "gemini") chat.reply(time(row.timestamp), row.model);
    }
    chat.finish();
  }
}

async function openCode(home: string, emit: Emit, builder: HistoryBuilder, warnings: string[]) {
  const file = join(process.env.XDG_DATA_HOME || join(home, ".local/share"), "opencode/opencode.db");
  await database(file, warnings, "OpenCode", db => {
    const rows = db.prepare(`SELECT m.id, m.session_id, m.time_created, m.data, s.parent_id,
      (SELECT json_extract(p.data, '$.text') FROM part p WHERE p.message_id=m.id
       AND json_extract(p.data,'$.type')='text' AND coalesce(json_extract(p.data,'$.synthetic'),0)=0
       ORDER BY p.time_created LIMIT 1) AS prompt
      FROM message m JOIN session s ON s.id=m.session_id ORDER BY m.session_id,m.time_created`);
    let session = "", chat: Dialogue | undefined;
    for (const r of rows.iterate()) {
      const x = parse(String(r.data));
      if (!x) continue;
      const id = String(r.session_id), at = Number(r.time_created);
      if (r.parent_id) {
        builder.addDelegation("opencode", hash(String(r.parent_id)), hash(id), at, x.modelID);
        continue;
      }
      if (session !== id) { chat?.finish(); session = id; chat = new Dialogue(emit, "opencode", id); }
      if (x.role === "user") chat?.user(at, r.prompt, String(r.id));
      if (x.role === "assistant") chat?.reply(time(x.time?.completed ?? at), x.modelID);
    }
    chat?.finish();
  });
}

function qwen(home: string, emit: Emit) {
  for (const f of walkFiles([join(home, ".qwen/projects")], n => n.endsWith(".jsonl"))) {
    if (basename(dirname(f)) !== "chats") continue;
    let chat: Dialogue | undefined;
    for (const row of lines(f)) {
      chat ??= new Dialogue(emit, "qwen", row.sessionId || basename(f, ".jsonl"));
      if (row.type === "user" && row.message?.role === "user") {
        const body = text(row.message.parts);
        if (body) chat.user(time(row.timestamp), body, row.uuid);
      } else if (row.type === "assistant" && row.message?.role === "model") {
        chat.reply(time(row.timestamp), row.model);
      }
    }
    chat?.finish();
  }
}

function hermes(home: string, emit: Emit) {
  const root = process.env.HERMES_HOME || join(home, ".hermes");
  for (const f of walkFiles([join(root, "sessions")], n => n.endsWith(".jsonl"))) {
    const chat = new Dialogue(emit, "hermes", basename(f, ".jsonl"));
    let model: string | undefined;
    for (const row of lines(f)) {
      if (row.role === "session_meta") {
        if (row.parent_session_id || row.source === "subagent") break;
        model = row.model;
      }
      if (row.role === "user") chat.user(time(row.timestamp), row.content, row.id);
      if (row.role === "assistant") chat.reply(time(row.timestamp), row.model || model);
    }
    chat.finish();
  }
}

function clineCli(home: string, emit: Emit) {
  for (const f of walkFiles([join(home, ".cline/data/sessions")], n => n.endsWith(".messages.json"))) {
    const doc = parse(readMaybeZstdText(f) ?? "");
    if (!Array.isArray(doc?.messages) || doc.origin?.parentThreadId || doc.origin?.subagent) continue;
    const chat = new Dialogue(emit, "cline", doc.sessionId || basename(f, ".messages.json"));
    for (const row of doc.messages) {
      if (row?.role === "user" && Array.isArray(row.content)) {
        const body = text(row.content.filter((part: Row) => part?.type === "text"))
          .replace(/^<user_input\b[^>]*>([\s\S]*)<\/user_input>$/, "$1").trim();
        if (body) chat.user(time(row.ts), body, row.id);
      }
      if (row?.role === "assistant") chat.reply(time(row.ts), row.modelInfo?.id);
    }
    chat.finish();
  }
}

const editorRoots = ["Library/Application Support", ".config", "AppData/Roaming"];
const extensions = {
  cline: "saoudrizwan.claude-dev",
  roocode: "rooveterinaryinc.roo-cline",
  kilocode: "kilocode.kilo-code",
};

// These extensions store the initial user task as the first "say/text" row.
// Later "say/text" rows are assistant output, including streamed partials.
function extensionTasks(home: string, emit: Emit) {
  const roots = editorRoots.flatMap(base => ["Code", "Cursor"].map(app => join(home, base, app)));
  roots.push(join(home, ".vscode-server/data"));
  for (const [driver, extension] of Object.entries(extensions)) {
    for (const root of roots) {
      for (const dir of directories(join(root, "User/globalStorage", extension, "tasks"))) {
        const meta = parse(readMaybeZstdText(join(dir, "history_item.json")) ?? "");
        if (meta?.parentTaskId) continue;
        const data = readMaybeZstdText(join(dir, "ui_messages.json"));
        if (!data) continue;
        let rows: unknown;
        try { rows = JSON.parse(data); } catch { continue; }
        if (!Array.isArray(rows)) continue;
        const chat = new Dialogue(emit, driver, basename(dir));
        for (const [i, row] of rows.entries()) {
          if (row?.type !== "say" || row.partial) continue;
          const at = time(row.ts);
          if ((i === 0 && row.say === "text") || row.say === "user_feedback" || row.say === "user_feedback_diff") {
            chat.user(at, row.text);
          } else if (row.say === "text" || row.say === "reasoning" || row.say === "completion_result") {
            chat.reply(at);
            if (row.say === "completion_result") chat.finish();
          }
        }
        chat.finish();
      }
    }
  }
}

async function cursor(home: string, emit: Emit, warnings: string[]) {
  for (const base of editorRoots) {
    const file = join(home, base, "Cursor/User/globalStorage/state.vscdb");
    await database(file, warnings, "Cursor", db => {
      const read = db.prepare("SELECT CAST(value AS TEXT) AS data FROM cursorDiskKV WHERE key=?");
      const composers = db.prepare("SELECT key, CAST(value AS TEXT) AS data FROM cursorDiskKV WHERE key GLOB 'composerData:*'");
      for (const row of composers.iterate()) {
        const id = String(row.key).slice("composerData:".length);
        const doc = parse(String(row.data));
        const chat = new Dialogue(emit, "cursor", id);
        const seen = new Set<string>();
        function consume(headers: unknown) {
          if (!Array.isArray(headers)) return;
          for (const header of headers) {
            if (typeof header?.bubbleId !== "string" || seen.has(header.bubbleId)) continue;
            seen.add(header.bubbleId);
            const key = "bubbleId:" + id + ":" + header.bubbleId;
            const item = parse(String(read.get(key)?.data));
            if (item?.type === 1) chat.user(time(item.createdAt), item.text, header.bubbleId);
            if (item?.type === 2) chat.reply(time(item.createdAt), item.modelInfo?.modelName);
          }
        }
        if (doc && Number.isSafeInteger(doc.headerLog?.chunkCount) && doc.headerLog.chunkCount > 0) {
          const chunks = db.prepare("SELECT CAST(value AS TEXT) AS data FROM cursorDiskKV WHERE key >= ? AND key < ? ORDER BY key");
          const prefix = "composerConvHeaders:" + id + ":";
          for (const part of chunks.iterate(prefix, prefix + String(doc.headerLog.chunkCount).padStart(6, "0"))) {
            try { consume(JSON.parse(String(part.data))); } catch { /* incomplete chunk */ }
          }
          if (!seen.size) consume(doc.fullConversationHeadersOnly);
        } else consume(doc?.fullConversationHeadersOnly);
        chat.finish();
      }
    });
  }
}

export async function collectTranscripts(builder: HistoryBuilder, warnings: string[], home = homedir()) {
  const counts = new Map<string, { sessions: Set<string>; prompts: number }>();
  const emit: Emit = (driver, session, {at, body, id, model, end}) => {
    if (!body || typeof session !== "string" || !inWrappedYear(at)) return;
    const threadId = driver + ":" + hash(session);
    const sourceId = typeof id === "string" && id ? JSON.stringify([session, id]) : undefined;
    if (!builder.addPrompt({ driver, threadId, at, sourceId, text: body,
      rawModel: typeof model === "string" ? model : undefined, untyped: body.startsWith("/") })) return;
    if (end && end > at && end - at <= 3 * 3600000) builder.addTurn(threadId, at, end);
    const row = counts.get(driver) ?? { sessions: new Set<string>(), prompts: 0 };
    row.sessions.add(threadId);
    row.prompts++;
    counts.set(driver, row);
  };
  deepseek(home, emit);
  await aside(home, emit, builder, warnings);
  piTranscripts(home, emit);
  gemini(home, emit);
  qwen(home, emit);
  hermes(home, emit);
  clineCli(home, emit);
  extensionTasks(home, emit);
  await openCode(home, emit, builder, warnings);
  await cursor(home, emit, warnings);
  return Object.fromEntries([...counts].map(([key, value]) =>
    [key, { sessions: value.sessions.size, prompts: value.prompts }]));
}
