// CodexHost MCP bridge backend.
// Exposes ctx.activity / ctx.harnesses / ctx.windows as MCP tools over a
// local HTTP endpoint plus a real-time SSE stream (GET /events).
// Runs inside the shared Host single-instance Node backend.

import http from "node:http";

const HOST = "127.0.0.1";
const PORT = Number(process.env.CXHB_MCP_PORT || 0); // 0 = pick a free port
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
