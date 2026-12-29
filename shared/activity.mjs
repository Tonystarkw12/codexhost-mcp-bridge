// Shared activity formatting used by the page and the widget.
// Source shape comes from ctx.activity.read(): { epoch, revision, running, waiting, sessions, notifications }.

export function summarize(activity) {
  if (!activity) return null;
  const sessions = Array.isArray(activity.sessions) ? activity.sessions : [];
  const notifications = Array.isArray(activity.notifications) ? activity.notifications : [];
  const running = Number.isFinite(activity.running) ? activity.running : sessions.filter((s) => s && s.running).length;
  const waiting = Number.isFinite(activity.waiting) ? activity.waiting : sessions.filter((s) => s && s.waiting).length;
  return {
    epoch: activity.epoch ?? null,
    revision: activity.revision ?? null,
    running,
    waiting,
    total: sessions.length,
    sessions: sessions.slice(0, 32),
    notifications: notifications.slice(0, 10)
  };
}

export function formatTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleTimeString();
}
