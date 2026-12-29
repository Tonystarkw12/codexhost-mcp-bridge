import { summarize } from "../shared/activity.mjs";

function esc(value) {
  return String(value ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}

export async function mount(root, api) {
  root.innerHTML = `
    <div class="cxhb-widget" part="root">
      <div class="cxhb-widget-head">
        <span class="cxhb-widget-dot"></span>
        <span class="cxhb-widget-label">CodexHost</span>
      </div>
      <div class="cxhb-widget-stats">
        <span>运行 <b>–</b></span>
        <span>等待 <b>–</b></span>
      </div>
      <div class="cxhb-widget-sessions"></div>
    </div>
  `;

  const stats = root.querySelectorAll(".cxhb-widget-stats b");
  const sessionBox = root.querySelector(".cxhb-widget-sessions");

  const render = (activity) => {
    const snap = summarize(activity);
    if (!snap) return;
    if (stats[0]) stats[0].textContent = snap.running ?? "–";
    if (stats[1]) stats[1].textContent = snap.waiting ?? "–";
    const sessions = snap.sessions.slice(0, 3);
    sessionBox.innerHTML = sessions.length
      ? sessions.map((s) => `<div class="cxhb-widget-row"><span class="cxhb-dot ${s.running ? "is-running" : ""}"></span><span>${esc(s.title || s.id)}</span></div>`).join("")
      : '<div class="cxhb-widget-empty">暂无会话</div>';
  };

  let unwatch = null;
  try {
    const app = await api.backend.invoke("info");
    render(app);
    unwatch = api.storage.onChange(() => {});
  } catch {
    // backend optional at runtime; widget still renders shell
  }

  api.signal.addEventListener("abort", () => {});

  return () => {
    if (typeof unwatch === "function") unwatch();
    root.replaceChildren();
  };
}
