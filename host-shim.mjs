// Minimal host shim so the MCP bridge backend can run standalone (outside the
// real shared Host). When the real Host loads the extension, it provides the
// real ctx.activity / ctx.harnesses / ctx.windows; this shim supplies mock data
// for local/public demo and testing.

import backend from "./backend/index.mjs";

const sessions = [
  { id: "s-demo-1", title: "MCP bridge public tunnel demo", running: true, waiting: false, updatedAt: Date.now() },
  { id: "s-demo-2", title: "Phone link tunnel (untouched)", running: false, waiting: true, updatedAt: Date.now() }
];

const ctx = {
  extensionId: "codexhost-mcp",
  extensionDir: new URL(".", import.meta.url).pathname,
  dataDir: "/home/tony/.codexhost/host-extension-data/codexhost-mcp",
  activity: {
    read: async () => ({
      epoch: 1,
      revision: 1,
      running: 1,
      waiting: 1,
      sessions,
      notifications: [
        { kind: "info", summary: "codexhost-mcp bridge online via public tunnel", time: Date.now() }
      ]
    })
  },
  harnesses: {
    describe: async (id) => ({ id, name: "Codex", icon: "assets/icon.png", iconStyle: "codex" })
  },
  windows: {
    showHost: (route) => console.log("[shim] showHost", route)
  },
  handle(method, handler) {
    this._handles[method] = handler;
  },
  _handles: {},
  track() {}
};

const cleanup = await backend.activate(ctx);
console.log("[shim] bridge active on http://127.0.0.1:47699/mcp");
process.on("SIGTERM", () => { cleanup(); process.exit(0); });
process.on("SIGINT", () => { cleanup(); process.exit(0); });
