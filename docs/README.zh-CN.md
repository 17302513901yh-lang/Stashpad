Follows README version 0.9

# Stashpad

**让不同的 AI 编程助手共用一份本地项目记忆。**

昨天用 Codex 定下的方案，今天换到 Cursor，还得从头解释吗？Stashpad 把决定、理由和出处写进项目里的 Markdown 文件。换个工具、另开会话，或者压缩上下文之后，助手都可以查到这些记录。

Stashpad 支持 Claude Code、Codex、OpenCode、Cursor、VS Code、Gemini CLI、Copilot CLI 等 MCP 客户端。只用命令行也可以。基本功能无需云服务、账号或模型。

**0.9.0 新增了 `stashpad connect` 命令。** 它能一次配置本机上的多个助手。每个助手都能查到项目记忆和全局规则。用 `stashpad sessions` 还能找回同一项目在其他应用里的对话。按语义检索时，可选用本机模型。详见[更新记录](../CHANGELOG.md)。

## 快速上手

需要 Node.js 20 或更高版本。在项目根目录运行前两条命令，先看 Stashpad 找到了哪些应用、准备改哪些设置。确认范围后再执行第三条。

```bash
npm install -g stashpad
stashpad connect                # 只预览，不修改配置
stashpad connect --yes          # 确认后备份原文件、写入配置，并检查服务器能否响应
```

看到 `The server answered with 11 tools.` 后，重启刚接入的应用，问助手「关于这个项目，你记得什么？」

Stashpad 可识别 [24 种应用](ANY-AGENT.md#connect-every-app-at-once)。只想连接其中几种，可以先用 `stashpad connect codex cursor` 预览。需要手动配置时，`stashpad setup` 会打印可供粘贴的设置。要移除接入项，可用 `stashpad connect --undo --yes`。

如果应用连不上，运行 `stashpad doctor --client`。它会按客户端的方式启动服务器，正常时可看到 `client start: the server answered with 11 tools in ... ms` 和 `Nothing is broken.`。

Claude Code 用户也可以在应用内安装插件。依次执行 `/plugin marketplace add laaielichter/stashpad` 和 `/plugin install stashpad@stashpad`。在 [ReversePort 市场](../README.md#sister-tools)里，插件名为 `stashpad@reverseport`。暂时不需要自动提醒时，用 `stashpad hooks off` 暂停当前项目的钩子。[查看各个钩子的作用](HOOKS.md)

## 助手能用哪些工具？

| 要做的事 | MCP 工具 |
| --- | --- |
| 开始任务前，按字符数上限读取相关规则、文件信息、决策和已解决的问题 | `stashpad_context` |
| 搜索记忆、查看原文和出处、找最近的记录，或按名称汇总 | `stashpad_search`、`stashpad_get`、`stashpad_recent`、`stashpad_about` |
| 查找当前项目在不同应用里的历史对话 | `stashpad_sessions` |
| 提议新增记忆，或标记一条记忆已不再适用，等人确认 | `stashpad_save`、`stashpad_forget` |
| 留下交接说明，或读取上一次留下的说明 | `stashpad_handoff` |
| 反馈一条记忆是否有用、过时或有误，或查看某个日期前后的变化 | `stashpad_feedback`、`stashpad_timeline` |

检索结果带有核验结论和可信度分数。助手可以只取命中的那一行，也可以一次读取多条记忆。全局记忆会标为 `global`。所有客户端都会收到简短的使用提示。详见[助手指南](../AGENT-GUIDE.md)和 [MCP 版本说明](ANY-AGENT.md#which-mcp-versions)。

## 为什么选 Stashpad？

- **压缩上下文后还能接着做。** 安装 Claude Code 插件后，开始会话或执行 `/compact` 时，助手会再次看到置顶规则和最新的交接说明。
- **重要规则可以置顶。** `stashpad pin` 让关键规则出现在每份项目摘要里。
- **可以对照代码核实记忆。** `stashpad verify` 检查文件、脚本和版本，列出判断依据。`stashpad decide` 记录选择与理由，`stashpad solved` 还能记下试过但没用的办法。详见[核验说明](VERIFY.md)。
- **是否采纳由你决定。** 来自助手、工具和网页的提议先进入待审队列。Stashpad 会拒绝高度重复的内容、识别出的密钥和隐藏文字，跳过 `<private>` 与 `</private>` 之间的内容。
- **每条记忆都是你能直接查看和修改的文件。** Markdown 文件里有来源和日期，可以纳入 Git。旧事实失效时会保留原记录。
- **可以查看助手读到了什么。** `stashpad shown` 列出展示给助手的记忆。运行 `stashpad ui`，可在本地页面审阅、搜索和整理。
- **同一项目的多个工作树共用记忆。** 并发写入有锁，修改前有快照。需要时还可以[启用加密](ENCRYPTION.md)。

## 会话的开始与结束

只用命令行也能交接。最后一条命令会把项目摘要写进 `AGENTS.md`，提交文件前先检查其中有没有不宜公开的内容。

```bash
stashpad brief                  # 查看置顶规则、最近的记忆和待接手的工作
stashpad context "add a retry to the upload" --files src/upload.ts
stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite
stashpad handoff leave --text "Half done: auth. Next: tests."
stashpad sync-agents AGENTS.md  # 把摘要写入助手会读取的文件，不需要 MCP
```

历史对话只在查询时读取，值得保留的内容仍要经过审阅。用 `stashpad sessions --off` 可以关闭本机的对话检索。详见[跨应用查找对话](ANY-AGENT.md#what-was-said-in-another-app)。

更多命令和用法见[英文 README](../README.md)。
