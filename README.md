# CodexHost MCP Bridge

将 [CodexHost](https://github.com/BytePioneer-AI/codex-host) 暴露为本机 **MCP 服务器**（manifestVersion: 2 统一 Host 扩展）。其他 Agent 可通过 MCP 读取 CodexHost 的实时活动、会话与通知，**双向**读取线程消息并向线程发送新指令，构成"agy 回复 → 总结 → 下指令 → agy 继续"的闭环工作流。

## 功能

- **MCP 工具**（Streamable HTTP 端点 `/mcp`，随共享 Host 单实例启动）：

| 工具 | 说明 |
| --- | --- |
| `codexhost_status` | 当前活动摘要（epoch、revision、运行/等待计数、会话摘要） |
| `codexhost_sessions` | 列出会话，按 `running` / `waiting` / `all` 过滤 |
| `codexhost_notifications` | 最近通知摘要（不含提示词与工具输出） |
| `codexhost_threads` | 列出线程，按状态过滤 |
| `codexhost_read_thread` | 读取线程消息：每个 Turn 的用户消息与 Agent 最终回复 |
| `codexhost_send_message` | 向线程发送新指令（plain / steer / mailbox / interrupt 模式） |
| `codexhost_harness` | 按 id 读取已安装 Harness 的展示元数据 |
| `codexhost_show_host` | 唤起 CodexHost Desktop Shell |
| `codexhost_bridge_info` | 桥接端点、协议版本与工具名 |

- **实时 SSE 流**：`GET /events`，活动 epoch 或通知 revision 变化时推送完整快照。
- **独立管理页（page）** 与 **主窗口挂件（widget）**。
- **单实例后端（backend）**：由共享 Host 唯一托管，Desktop/Web 共享同一实例。

## 闭环工作流

```
agy 回复 → codexhost_read_thread 读回消息 → 你的 Agent 总结分析
       → 做出下一步指示 → codexhost_send_message 发送
       → CodexHost 起新 Turn → agy 继续任务 → 循环
```

`codexhost_send_message` 的 `mode`：plain（默认，忙碌时拒绝）、steer（调整运行中的 Turn）、mailbox（排队，空闲时投递）、interrupt（取消当前 Turn 再发）。返回 delivery 信息；用 read/wait 观察结果。

**读写路径**：线程读/写优先走 CodexHost **官方外部客户端 MCP 端点**（`codexhost client add` 注册、dispatch 权限），`codexhost` CLI 作为兜底——与 Desktop 同一套语义。

## 安装

1. 从 Releases 下载 `codexhost-mcp.zip`，或在 Desktop「设置 → 插件」/ Web「插件」工作区导入本仓库源码目录（`localDir` 指向仓库根）。
2. 启用插件：含 `widget` 的扩展启用后主窗口自动出现挂件；含 `page` 的扩展可在「插件页面」分组或 Web「插件」工作区顶部切页栏打开。
3. 在管理页「MCP 接入」卡片复制端点配置，粘到任意 MCP 客户端：

```json
{ "mcpServers": { "codexhost": { "url": "http://127.0.0.1:47699/mcp", "transport": "http" } } }
```

## 本地开发

```bash
node --check backend/index.mjs   # 语法检查
zip -r codexhost-mcp.zip . -x '*.git*'   # 打包（manifest.json 位于包根）
```

## 边界

读取走 `ctx.activity` / `ctx.harnesses`；写指令走官方 `codexhost thread send` CLI 或官方外部客户端 MCP（与 Desktop 相同的调整操作）；不绕过 Host API。
