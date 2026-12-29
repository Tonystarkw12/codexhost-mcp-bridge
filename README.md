# CodexHost MCP Bridge

将 [CodexHost](https://github.com/BytePioneer-AI/codex-host) 包装为本机 **MCP 服务器**（manifestVersion: 2 统一 Host 扩展），其他 Agent 可通过 MCP 工具读取 CodexHost 的实时活动、会话与通知，并通过 SSE 实时流订阅推送增量。

## 功能

- **MCP 工具**（Streamable HTTP 端点 `/mcp`，随共享 Host 单实例启动）：

| 工具 | 说明 |
| --- | --- |
| `codexhost_status` | 当前活动摘要（epoch、revision、运行/等待计数、会话摘要） |
| `codexhost_sessions` | 列出会话，按 `running` / `waiting` / `all` 过滤 |
| `codexhost_notifications` | 最近通知摘要（不含提示词与工具输出） |
| `codexhost_harness` | 按 id 读取已安装 Harness 的展示元数据 |
| `codexhost_show_host` | 唤起 CodexHost Desktop Shell |
| `codexhost_bridge_info` | 桥接端点、协议版本与工具名 |

- **实时 SSE 流**：`GET /events`，活动 epoch 或通知 revision 变化时推送完整快照。
- **独立管理页（page）**：实时活动/会话/通知面板 + MCP 接入配置一键复制。
- **主窗口挂件（widget）**：Shadow DOM 挂件，仅交互区 `pointer-events: auto`。
- **单实例后端（backend）**：由共享 Host 唯一托管，Desktop/Web 多标签共享同一 PID 与数据。

## 安装

1. 从 Releases 下载 `codexhost-mcp.zip`，或在 Desktop「设置 → 插件」/ Web「插件」工作区导入本仓库源码目录（`localDir` 指向仓库根）。
2. 启用插件：含 `widget` 的扩展启用后主窗口自动出现挂件；含 `page` 的扩展可在「插件页面」分组或 Web「插件」工作区顶部切页栏打开。
3. 在管理页「MCP 接入」卡片复制端点配置，粘到任意 MCP 客户端：

```json
{ "mcpServers": { "codexhost": { "url": "http://127.0.0.1:<port>/mcp", "transport": "http" } } }
```

## 本地开发

```bash
node --check backend/index.mjs   # 语法检查
zip -r codexhost-mcp.zip . -x '*.git*'   # 打包（manifest.json 位于包根）
```

## 边界

桥接以读取为主：仅暴露 `ctx.activity` / `ctx.harnesses` / `ctx.windows`，不启动、停止或改派 Thread。
