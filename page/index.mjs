import { formatTime } from "../shared/activity.mjs";

function esc(value) {
  return String(value ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}

export async function mount(root, api) {
  root.innerHTML = `
    <div class="cxhb-shell">
      <header class="cxhb-head">
        <div>
          <h1>CodexHost MCP Bridge</h1>
          <p class="cxhb-sub">实时活动流 · 会话 · 通知</p>
        </div>
        <div class="cxhb-endpoint" id="cxhb-endpoint">连接中…</div>
      </header>

      <section class="cxhb-grid">
        <div class="cxhb-card">
          <h2>实时活动</h2>
          <div class="cxhb-stats" id="cxhb-stats">
            <span class="cxhb-stat">运行 <b id="cxhb-running">–</b></span>
            <span class="cxhb-stat">等待 <b id="cxhb-waiting">–</b></span>
            <span class="cxhb-stat">会话 <b id="cxhb-total">–</b></span>
            <span class="cxhb-stat">Epoch <b id="cxhb-epoch">–</b></span>
          </div>
        </div>
        <div class="cxhb-card">
          <h2>会话列表</h2>
          <ul class="cxhb-list" id="cxhb-sessions"><li class="cxhb-empty">暂无会话</li></ul>
        </div>
        <div class="cxhb-card">
          <h2>最近通知</h2>
          <ul class="cxhb-list" id="cxhb-notifications"><li class="cxhb-empty">暂无通知</li></ul>
        </div>
      </section>

      <section class="cxhb-card">
        <h2>MCP 接入</h2>
        <p class="cxhb-hint">将下面的端点配置到任意 MCP 客户端（Claude Code / Codex / OpenCode 等）：</p>
        <pre class="cxhb-code" id="cxhb-code">加载中…</pre>
        <button class="cxhb-copy" id="cxhb-copy">复制配置</button>
      </section>
    </div>
  `;

  const el = (id) => root.querySelector(id);
  const endpointEl = el("#cxhb-endpoint");
  const codeEl = el("#cxhb-code");
  const copyBtn = el("#cxhb-copy");

  const render = (activity) => {
    if (!activity) return;
    el("#cxhb-running").textContent = activity.running ?? "–";
    el("#cxhb-waiting").textContent = activity.waiting ?? "–";
    el("#cxhb-total").textContent = activity.total ?? activity.sessions.length;
    el("#cxhb-epoch").textContent = activity.epoch ?? "–";

    const sessions = activity.sessions || [];
    const sessionList = el("#cxhb-sessions");
    sessionList.innerHTML = sessions.length
      ? sessions.map((s) => `<li class="cxhb-item"><span class="cxhb-dot ${s.running ? "is-running" : ""}"></span><span class="cxhb-title">${esc(s.title || s.id)}</span><span class="cxhb-time">${formatTime(s.updatedAt)}</span></li>`).join("")
      : '<li class="cxhb-empty">暂无会话</li>';

    const notifications = activity.notifications || [];
    const notifList = el("#cxhb-notifications");
    notifList.innerHTML = notifications.length
      ? notifications.map((n) => `<li class="cxhb-item"><span class="cxhb-title">${esc(n.summary || n.kind || "通知")}</span><span class="cxhb-time">${formatTime(n.time)}</span></li>`).join("")
      : '<li class="cxhb-empty">暂无通知</li>';
  };

  const updateEndpoint = (info) => {
    endpointEl.textContent = info.endpoint || "本地端点";
    codeEl.textContent = JSON.stringify({
      mcpServers: {
        codexhost: { url: info.endpoint, transport: "http" }
      }
    }, null, 2);
  };

  const { app } = await api.backend.invoke("info");
  if (app && app.endpoint) api.storage.set({ endpoint: app.endpoint }).catch(() => {});
  updateEndpoint(app);

  const stopWatching = api.storage.onChange((settings) => {
    if (settings && settings.endpoint) updateEndpoint({ endpoint: settings.endpoint });
  });

  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(codeEl.textContent);
      copyBtn.textContent = "已复制 ✓";
      setTimeout(() => (copyBtn.textContent = "复制配置"), 1500);
    } catch {
      copyBtn.textContent = "复制失败";
    }
  });

  api.signal.addEventListener("abort", () => {});

  return () => {
    stopWatching();
    copyBtn.removeEventListener("click", () => {});
    root.replaceChildren();
  };
}
