// CodexHost MCP bridge backend.
// Exposes ctx.activity / ctx.harnesses / ctx.windows as MCP tools over a
// local HTTP endpoint plus a real-time SSE stream (GET /events).
// Runs inside the shared Host single-instance Node backend.

import http from "node:http";
import fs from "node:fs";
import { spawn } from "node:child_process";

const HOST = "127.0.0.1";
const PORT = Number(process.env.CXHB_MCP_PORT || 47699); // fixed local port for the public tunnel
const BRIDGE_ID = "codexhost-mcp-bridge";

function toolSchemas() {
  return [
    {
      name: "codexhost_status",
      description: "Read the current CodexHost activity summary: epoch, revision, running/waiting counts and up to 32 session summaries.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false }
    },
    {
      name: "codexhost_sessions",
      description: "List CodexHost sessions. state filters by running, waiting or all (default all).",
      inputSchema: {
        type: "object",
        properties: { state: { type: "string", enum: ["running", "waiting", "all"] } },
        additionalProperties: false
      }
    },
    {
      name: "codexhost_notifications",
      description: "Read recent CodexHost notification summaries (no prompts or tool output). limit defaults to 20, max 256.",
      inputSchema: {
        type: "object",
        properties: { limit: { type: "integer", minimum: 1, maximum: 256 } },
        additionalProperties: false
      }
    },
    {
      name: "codexhost_harness",
      description: "Read display metadata (name, icon, iconStyle) for an installed harness id.",
      inputSchema: {
        type: "object",
        properties: { harnessId: { type: "string" } },
        required: ["harnessId"],
        additionalProperties: false
      }
    },
    {
      name: "codexhost_threads",
      description: "List CodexHost threads. Optional state filter: running, completed, all (default all). Returns threadId, title, status, harness, model.",
      inputSchema: {
        type: "object",
        properties: {
          state: { type: "string", enum: ["running", "completed", "all"] },
          limit: { type: "integer", minimum: 1, maximum: 100 }
        },
        additionalProperties: false
      }
    },
    {
      name: "codexhost_read_thread",
      description: "Read a thread's messages: user messages and the agent's final reply per Turn (--view messages), or the latest Turn result (--view result). Returns verbatim text; tool calls and reasoning are omitted.",
      inputSchema: {
        type: "object",
        properties: {
          threadId: { type: "string" },
          view: { type: "string", enum: ["messages", "result"] }
        },
        required: ["threadId"],
        additionalProperties: false
      }
    },
    {
      name: "codexhost_send_message",
      description: "Send a message/instruction to a CodexHost thread (starts a new Turn). mode: steer (adjust the running Turn), mailbox (queued, delivered when free), plain (default, fails while busy), interrupt (cancel current Turn then send). Returns delivery info.",
      inputSchema: {
        type: "object",
        properties: {
          threadId: { type: "string" },
          message: { type: "string" },
          mode: { type: "string", enum: ["plain", "steer", "mailbox", "interrupt"] },
          watch: { type: "boolean" }
        },
        required: ["threadId", "message"],
        additionalProperties: false
      }
    },
    {
      name: "codexhost_show_host",
      description: "Bring up the CodexHost Desktop Shell on this machine (no-op on remote browsers).",
      inputSchema: { type: "object", properties: {}, additionalProperties: false }
    },
    {
      name: "codexhost_bridge_info",
      description: "Return the MCP bridge endpoint, protocol version and tool names.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false }
    }
  ];
}

function textResult(content) {
  return { content: [{ type: "text", text: JSON.stringify(content, null, 2) }] };
}


function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Official external-client MCP endpoint (registered via `codexhost client add`).
// Preferred over the CLI: one HTTP POST per call, same semantics as Desktop.
const MCP_TOKEN_FILE = "/home/tony/.codexhost/client-tokens/mcp-bridge.mjs";
let mcpToken = null;
function loadMcpToken() {
  if (mcpToken !== null) return mcpToken;
  try {
    const src = fs.readFileSync(MCP_TOKEN_FILE, "utf8");
    mcpToken = /token:\s*"([A-Za-z0-9_-]+)"/.exec(src)?.[1] || null;
  } catch { mcpToken = null; }
  return mcpToken;
}
async function mcpCall(method, params) {
  const token = loadMcpToken();
  if (!token) throw new Error("official MCP token missing; runCli fallback unavailable too");
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || {} });
  const res = await fetch("http://127.0.0.1:4398/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body,
    signal: AbortSignal.timeout(60000)
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || "mcp error");
  return json.result;
}

// Run the codexhost CLI (fallback control surface) and return parsed JSON.
function runCli(args, opts) {
  return new Promise((resolve, reject) => {
    const child = spawn("codexhost", args, {
      cwd: (opts && opts.cwd) || process.cwd(),
      env: process.env,
      shell: false
    });
    const timer = setTimeout(() => child.kill("SIGTERM"), (opts && opts.timeout) || 120000);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr.trim() || "codexhost exited with code " + code));
        return;
      }
      try {
        resolve(stdout.trim().startsWith("{") || stdout.trim().startsWith("[") ? JSON.parse(stdout) : stdout);
      } catch {
        resolve(stdout);
      }
    });
  });
}

async function pickActivity(ctx) {
  if (!ctx.activity || typeof ctx.activity.read !== "function") {
    return { error: "activity api unavailable on this host build" };
  }
  try {
    const value = await ctx.activity.read();
    return value && typeof value === "object" ? value : { error: "activity read returned empty" };
  } catch (err) {
    return { error: "activity read failed: " + String(err && err.message ? err.message : err) };
  }
}

async function handleTool(ctx, name, params) {
  const safeParams = isPlainObject(params) ? params : {};
  switch (name) {
    case "codexhost_status":
      return textResult(await pickActivity(ctx));
    case "codexhost_sessions": {
      const activity = await pickActivity(ctx);
      let sessions = Array.isArray(activity.sessions) ? activity.sessions : [];
      const state = safeParams.state || "all";
      if (state === "running") sessions = sessions.filter((s) => s && s.running);
      if (state === "waiting") sessions = sessions.filter((s) => s && s.waiting);
      return textResult({ epoch: activity.epoch, revision: activity.revision, state, sessions });
    }
    case "codexhost_notifications": {
      const activity = await pickActivity(ctx);
      const limit = Math.min(256, Math.max(1, Number(safeParams.limit) || 20));
      return textResult({
        epoch: activity.epoch,
        revision: activity.revision,
        notifications: (activity.notifications || []).slice(0, limit)
      });
    }
    case "codexhost_harness": {
      const harnessId = safeParams.harnessId;
      if (typeof harnessId !== "string" || !harnessId) {
        return { isError: true, content: [{ type: "text", text: "harnessId is required" }] };
      }
      if (!ctx.harnesses || typeof ctx.harnesses.describe !== "function") {
        return textResult({ harnessId, found: false, error: "harnesses api unavailable on this host build" });
      }
      const meta = await ctx.harnesses.describe(harnessId);
      return textResult({ harnessId, found: Boolean(meta), meta: meta || null });
    }
    case "codexhost_threads": {
      const state = safeParams.state || "all";
      const limit = Math.min(100, Math.max(1, Number(safeParams.limit) || 25));
      let list;
      try { list = await mcpCall("tools/call", { name: "thread_list", arguments: { limit } }); }
      catch { list = await runCli(["thread", "list", "--limit", String(limit), "--format", "json"]); }
      const text = list?.content?.[0]?.text ? JSON.parse(list.content[0].text) : list;
      const threads = Array.isArray(text?.threads) ? text.threads : [];
      const filtered = state === "all" ? threads : threads.filter((t) => t.status === state);
      return textResult({ state, threads: filtered });
    }
    case "codexhost_read_thread": {
      const threadId = safeParams.threadId;
      if (typeof threadId !== "string" || !threadId) {
        return { isError: true, content: [{ type: "text", text: "threadId is required" }] };
      }
      const view = safeParams.view === "result" ? "result" : "messages";
      let out;
      try { out = await mcpCall("tools/call", { name: "thread_read", arguments: { threadId, view } }); }
      catch { out = await runCli(["thread", "read", threadId, "--view", view, "--format", "json"]); }
      if (out?.content?.[0]?.text) out = JSON.parse(out.content[0].text);
      return textResult(out);
    }
    case "codexhost_send_message": {
      const threadId = safeParams.threadId;
      const message = safeParams.message;
      if (typeof threadId !== "string" || !threadId) {
        return { isError: true, content: [{ type: "text", text: "threadId is required" }] };
      }
      if (typeof message !== "string" || !message.trim()) {
        return { isError: true, content: [{ type: "text", text: "message is required" }] };
      }
      const args = ["thread", "send", threadId, "--message", message];
      const mode = safeParams.mode || "plain";
      if (mode === "steer") args.push("--steer", "true");
      if (mode === "interrupt") args.push("--interrupt");
      if (mode === "mailbox") args.push("--mailbox", "true");
      if (safeParams.watch) args.push("--watch", "true", "--watch-timeout-ms", "60000");
      let out;
      try {
        out = await mcpCall("tools/call", { name: "thread_send", arguments: { threadId, message, ...(mode === "steer" ? { steer: true } : mode === "interrupt" ? { interrupt: true } : mode === "mailbox" ? { mailbox: true } : {}) } });
      } catch { out = await runCli(args, { timeout: 120000 }); }
      if (out?.content?.[0]?.text) out = JSON.parse(out.content[0].text);
      return textResult(out);
    }
    case "codexhost_show_host": {
      if (!ctx.windows || typeof ctx.windows.showHost !== "function") {
        return textResult({ shown: false, error: "windows api unavailable on this host build" });
      }
      ctx.windows.showHost("/");
      return textResult({ shown: true });
    }
    case "codexhost_bridge_info":
      return textResult({
        bridgeId: BRIDGE_ID,
        endpoint: process.env.CXHB_PUBLIC_ENDPOINT || null,
        protocolVersion: "2025-06-18",
        tools: toolSchemas().map((t) => t.name)
      });
    default:
      return { isError: true, content: [{ type: "text", text: "unknown tool: " + name }] };
  }
}

function sse(res, event, data) {
  res.write("event: " + event + "\n");
  res.write("data: " + JSON.stringify(data) + "\n\n");
}

export async function activate(ctx) {
  let activity = null;
  let lastEpoch = null;
  let lastRevision = null;
  let httpServer = null;
  let publicEndpoint = null;

  const listeners = new Set();
  const notify = (event, data) => {
    for (const listener of Array.from(listeners)) {
      try { listener(event, data); } catch { listeners.delete(listener); }
    }
  };

  const refresh = async () => {
    try {
      const next = await pickActivity(ctx);
      if (next && next.epoch !== undefined) lastEpoch = next.epoch;
      if (next && next.revision !== undefined) lastRevision = next.revision;
      activity = next;
      notify("activity", next);
    } catch {
      // transient read failure; keep last snapshot, retry on next tick
    }
  };

  const buildInfo = () => ({
    bridgeId: BRIDGE_ID,
    pid: process.pid,
    dataDir: ctx.dataDir || null,
    endpoint: publicEndpoint,
    protocolVersion: "2025-06-18",
    tools: toolSchemas().map((t) => t.name)
  });

  // Frontend pages/widgets call this via api.backend.invoke("info").
  ctx.handle("info", () => buildInfo());

  let refreshTimer = null;
  if (ctx.activity && typeof ctx.activity.read === "function") {
    refresh();
    refreshTimer = setInterval(refresh, 2000);
    if (typeof ctx.track === "function") ctx.track(refreshTimer);
  }

  httpServer = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://" + HOST);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "content-type, mcp-session-id");
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/mcp") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive"
      });
      const keepAlive = setInterval(() => sse(res, "ping", { t: Date.now() }), 15000);
      req.on("close", () => clearInterval(keepAlive));
      return;
    }

    if (req.method === "GET" && url.pathname === "/info") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(buildInfo()));
      return;
    }

    if (req.method === "GET" && url.pathname === "/events") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive"
      });
      if (activity) sse(res, "activity", activity);
      const keepAlive = setInterval(() => sse(res, "ping", { t: Date.now() }), 15000);
      const push = (event, data) => sse(res, event, data);
      listeners.add(push);
      req.on("close", () => {
        clearInterval(keepAlive);
        listeners.delete(push);
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/mcp") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", async () => {
        try {
          const message = JSON.parse(body);
          if (message.method === "initialize") {
            res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({
              jsonrpc: "2.0",
              id: message.id,
              result: {
                protocolVersion: "2025-06-18",
                capabilities: { tools: { listChanged: false } },
                serverInfo: { name: "codexhost-mcp-bridge", version: "1.3.0" },
                instructions: "Read and monitor CodexHost activity, sessions and notifications (codexhost_status / codexhost_sessions / codexhost_notifications), and bidirectionally read thread messages (codexhost_read_thread) and send instructions to threads (codexhost_send_message). List threads with codexhost_threads."
              }
            }));
            return;
          }
          if (message.method === "notifications/initialized") {
            res.writeHead(202);
            res.end();
            return;
          }
          if (message.method === "tools/list") {
            res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { tools: toolSchemas() } }));
            return;
          }
          if (message.method === "tools/call") {
            const result = await handleTool(ctx, message.params && message.params.name, message.params && message.params.arguments);
            res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({
              jsonrpc: "2.0",
              id: message.id,
              result: result.isError ? { content: result.content, isError: true } : result
            }));
            return;
          }
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "method not found: " + message.method } }));
        } catch (err) {
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32603, message: String(err && err.message ? err.message : err) }
          }));
        }
      });
      return;
    }

    res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "not found", path: url.pathname }));
  });

  await new Promise((resolve) => {
    httpServer.listen(PORT, HOST, () => {
      const address = httpServer.address();
      publicEndpoint = "http://" + HOST + ":" + address.port + "/mcp";
      process.env.CXHB_PUBLIC_ENDPOINT = publicEndpoint;
      resolve();
    });
  });
  return () => {
    if (refreshTimer) clearInterval(refreshTimer);
    if (httpServer) httpServer.close();
    listeners.clear();
  };
}

export default { activate };
