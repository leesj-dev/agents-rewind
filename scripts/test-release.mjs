// Run the extracted release with a synthetic home and no external Node on PATH.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { execFile, execFileSync } from "node:child_process";
import { createReadStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "wrapped-smoke-"));
const dir = join(root, "empty");
const home = join(root, "home");
const env = {
  HOME: home, USERPROFILE: home, PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root,
  npm_config_cache: join(root, "npm-cache"), npm_config_audit: "false",
  npm_config_registry: "http://127.0.0.1:1", npm_config_ignore_scripts: "true",
  TOKSCALE_CONFIG_DIR: join(home, ".config", "tokscale"),
};
function fixture(path, rows) {
  const file = join(home, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
}
const server = createServer((req, res) => {
  if (req.url !== "/agents-rewind.tgz") return res.writeHead(404).end();
  createReadStream("release/agents-rewind.tgz").pipe(res);
});
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  mkdirSync(dir);
  const windows = process.platform === "win32";
  const archive = resolve("release/agents-rewind.tgz");
  const files = execFileSync("tar", ["-tf", archive], {encoding:"utf8"});
  assert.doesNotMatch(files, /(^|\/)(node_modules|src|engine|\.env)(\/|$)/m);
  assert.match(files, /dist\/web\/index.html/);
  const start = "2026-10-01T12:00:00Z";
  const end = "2026-10-01T12:00:30Z";
  const text = "do not leak this prompt";
  fixture(".claude/projects/demo/demo.jsonl", [
    {type:"user", sessionId:"demo", timestamp:start, message:{content:text}},
    {type:"assistant", sessionId:"demo", timestamp:end, message:{model:"claude-opus-5-5"}},
  ]);
  fixture(".codex/sessions/demo.jsonl", [
    {type:"session_meta",timestamp:start,payload:{id:"demo"}},
    {type:"event_msg",timestamp:start,payload:{type:"task_started",turn_id:"a"}},
    {type:"event_msg",timestamp:start,payload:{type:"user_message",message:text}},
    {type:"event_msg",timestamp:end,payload:{type:"task_complete",turn_id:"a"}},
  ]);
  fixture(".gemini/antigravity/brain/demo/transcript.jsonl", [
    {type:"USER_INPUT",source:"USER_EXPLICIT",created_at:start,content:text},
    {type:"PLANNER_RESPONSE",created_at:end,model:"gemini-4-neon"},
  ]);
  function database(relative, sql, statements) {
    const path = join(home, relative);
    mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    try {
      db.exec(sql);
      for (const [query, ...params] of statements) db.prepare(query).run(...params);
    } finally { db.close(); }
  }
  const at = Date.parse(start);
  fixture(".claude/projects/demo/demo/subagents/agent-a.jsonl", [
    {type:"assistant", timestamp:start, sessionId:"demo", isSidechain:true, message:{model:"claude-sonnet-5"}},
  ]);
  fixture(".codex/sessions/child.jsonl", [
    {type:"session_meta", timestamp:start, payload:{id:"child",source:{subagent:{thread_spawn:{parent_thread_id:"demo"}}}}},
    {type:"event_msg",timestamp:start,payload:{type:"user_message",message:text}},
  ]);
  database(".gemini/antigravity/conversation_summaries.db",
    "CREATE TABLE conversation_summaries(conversation_id TEXT,parent_conversation_id TEXT)",
    [["INSERT INTO conversation_summaries VALUES (?,?)","child","demo"]]);
  fixture(".gemini/antigravity/brain/child/transcript.jsonl", [
    {type:"USER_INPUT",source:"USER_EXPLICIT",created_at:start,content:text},
  ]);
  fixture(".dsh/sessions/p/d/session.v4.jsonl", [
    {type:"session",id:"ds"}, {type:"user/message",time:at,data:{source:{kind:"runtime-context"},content:text}},
    {type:"user/message",time:at,data:{source:{kind:"user"},content:text}},
    {type:"assistant/message",time:at+30000,data:{message:{source:{model:"deepseek-flash"}}}},
  ]);
  const req = {timestamp:at,requestId:"req",message:{text},modelId:"copilot/gpt-5",result:{metadata:{promptTokens:123,outputTokens:45}}};
  fixture(".config/Code/User/workspaceStorage/p/chatSessions/chat.jsonl", [
    {kind:0,v:{requests:[{...req,requestId:"old"}]}}, {kind:2,k:["requests"],i:0,v:[req]},
  ]);
  fixture(".copilot/session-state/cli/events.jsonl", [{type:"user.message",timestamp:start,data:{content:text}}]);
  fixture(".aside/u/0/sessions/a/messages.jsonl", [{role:"user",content:text,timestamp:at}]);
  database(".aside/u/0/bayside.sqlite", "CREATE TABLE bayside_events(session TEXT,seq INTEGER,kind TEXT,at INTEGER,body TEXT)",
    [["INSERT INTO bayside_events VALUES ('b',1,'input',?,?)",at,JSON.stringify({requestId:"r",message:{role:"user",content:text}})]]);
  for (const folder of [".pi/agent", ".omp/agent", ".senpi/agent", ".prime/agent", ".config/kimchi/harness", ".openclaw/agents/a"]) {
    fixture(folder + "/sessions/p.jsonl", [{type:"message",timestamp:start,id:"id",message:{role:"user",content:text}}]);
  }
  fixture(".gemini/tmp/project/chats/session-1.json", [{sessionId:"g",messages:[{type:"user",timestamp:start,content:text}]}]);
  fixture(".qwen/projects/q/chats/sample.jsonl", [
    {type:"user",timestamp:start,sessionId:"q",uuid:"q1",message:{role:"user",parts:[{text}]}},
    {type:"user",timestamp:start,message:{role:"user",parts:[{functionResponse:{name:"test"}}]}},
    {type:"assistant",timestamp:end,message:{role:"model"},model:"qwen3-coder"},
  ]);
  fixture(".hermes/sessions/session_1.jsonl", [
    {role:"session_meta",model:"gpt-5"}, {role:"user",timestamp:start,content:text},
    {role:"tool",timestamp:start,content:text}, {role:"assistant",timestamp:end},
  ]);
  fixture(".cline/data/sessions/cli/cli.messages.json", [{messages:[
    {role:"user",ts:at,content:[{type:"text",text}]},
    {role:"user",ts:at+1,content:[{type:"tool_result",text}]},
    {role:"assistant",ts:at+30000,modelInfo:{id:"gpt-5"}},
  ]}]);
  for (const ext of ["saoudrizwan.claude-dev","rooveterinaryinc.roo-cline","kilocode.kilo-code"]) {
    const path = ".config/Code/User/globalStorage/"+ext+"/tasks/";
    const task = [
      {type:"say",say:"text",ts:at,text},
      {type:"say",say:"text",ts:at+3,partial:true,text},
      {type:"ask",ask:"tool",ts:at+4,text},
      {type:"say",say:"completion_result",ts:at+30000,text},
      {type:"say",say:"user_feedback",ts:at+31000,text},
    ];
    fixture(path+"parent/ui_messages.json",[task]);
    fixture(path+"child/ui_messages.json",[task]);
    fixture(path+"child/history_item.json",[{parentTaskId:"parent"}]);
  }
  database(".config/Cursor/User/globalStorage/state.vscdb","CREATE TABLE cursorDiskKV(key TEXT PRIMARY KEY,value TEXT)",[
    ["INSERT INTO cursorDiskKV VALUES ('composerData:c',?)",JSON.stringify({fullConversationHeadersOnly:[{bubbleId:"x"}]})],
    ["INSERT INTO cursorDiskKV VALUES ('bubbleId:c:x',?)",JSON.stringify({type:1,createdAt:start,text})],
    ["INSERT INTO cursorDiskKV VALUES ('composerData:d',?)",JSON.stringify({headerLog:{chunkCount:2}})],
    ["INSERT INTO cursorDiskKV VALUES ('composerConvHeaders:d:000000',?)",JSON.stringify([{bubbleId:"a"},{bubbleId:"a"}])],
    ["INSERT INTO cursorDiskKV VALUES ('composerConvHeaders:d:000001',?)",JSON.stringify([{bubbleId:"b"}])],
    ["INSERT INTO cursorDiskKV VALUES ('composerConvHeaders:d:000002',?)",JSON.stringify([{bubbleId:"stale"}])],
    ["INSERT INTO cursorDiskKV VALUES ('bubbleId:d:a',?)",JSON.stringify({type:1,createdAt:start,text})],
    ["INSERT INTO cursorDiskKV VALUES ('bubbleId:d:b',?)",JSON.stringify({type:2,createdAt:end,modelInfo:{modelName:"gpt-5"}})],
    ["INSERT INTO cursorDiskKV VALUES ('bubbleId:d:stale',?)",JSON.stringify({type:1,createdAt:end,text})],
  ]);
  database(".local/share/opencode/opencode.db",
    "CREATE TABLE session(id TEXT,parent_id TEXT);CREATE TABLE message(id TEXT,session_id TEXT,time_created INTEGER,data TEXT);CREATE TABLE part(message_id TEXT,time_created INTEGER,data TEXT)",[
      ["INSERT INTO session VALUES ('c',NULL)"],
      ["INSERT INTO message VALUES ('m','c',?,?)",at,JSON.stringify({role:"user"})],
      ["INSERT INTO part VALUES ('m',?,?)",at,JSON.stringify({type:"text",text})],
    ]);
  fixture(".config/tokscale/cursor-cache/usage.json", [{usageEventsDisplay:[{
    usageEventId:"e",conversationId:"private",timestamp:String(Date.parse(start)),
    model:"gpt-5",chargedCents:100,tokenUsage:{inputTokens:100,outputTokens:15,totalCents:100},
  }]}]);
  const url = "http://127.0.0.1:" + server.address().port + "/agents-rewind.tgz";
  const run = async args => (await promisify(execFile)("npx", ["--yes", url, ...args], {
    cwd:dir, env, encoding:"utf8", timeout:120000, shell:windows,
  })).stdout;
  const json = await run(["--offline", "--json"]);
  assert.ok(!json.includes(text));
  const {machines, statuses} = JSON.parse(json);
  assert.equal(statuses[0].status, "ready");
  const {history} = machines[0];
  const counts = {};
  for (const p of history.prompts) {
    const driver = history.threads[p.t].split(":")[0];
    counts[driver] = (counts[driver] ?? 0) + 1;
  }
  assert.deepEqual(counts, {claude:1,codex:1,antigravity:1,dsh:1,aside:2,
    pi:1,omp:1,senpi:1,"prime-agent":1,kimchi:1,openclaw:1,gemini:1,cursor:2,opencode:1,qwen:1,hermes:1,cline:3,roocode:2,kilocode:2});
  assert.ok(!history.spend.items.some(i=>i.d==="copilot"));
  for (const driver of ["cursor","qwen","hermes","cline"]) {
    const modeled = history.prompts.filter(p=>history.threads[p.t].startsWith(driver+":") && history.models[p.m]);
    assert.equal(modeled.length,1,driver);
    assert.match(history.models[modeled[0].m].name, driver==="qwen" ? /qwen/i : /gpt.?5/i);
  }
  assert.equal(history.tasks.length, 3);
  assert.deepEqual(history.turns.map(([,a,b]) => b-a), Array(11).fill(30000));
  assert.equal(history.spend.items.find(i=>i.d==="cursor").tokens,115);
  assert.match(await run(["--help"]), /agents-rewind \[options\]/);
  console.log(archive, "offline release and activity checks passed.");
} finally {
  server.close();
  rmSync(root, { recursive: true, force: true });
}
