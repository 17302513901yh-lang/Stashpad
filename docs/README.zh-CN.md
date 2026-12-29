Follows README version 0.6

# Stashpad

**好工作，值得记住。**

**给任何 AI 编码代理用的本地记忆：一个 MCP 服务器和一套 CLI，把带出处的纯 Markdown 笔记、待审阅队列和搜索留在本地。**

可配合 Claude Code、Codex、OpenCode、Cursor、VS Code、Gemini CLI，以及任何其他 MCP 客户端使用；也可以完全不用 MCP（直接用命令和 `AGENTS.md` 里的片段）。不需要模型、不联网、没有依赖：Node 20 或更新版本即可。

**0.6.0 新增：对照代码检查记忆。** `stashpad verify` 拿每条记忆去对照仓库现在的样子，给出结论（`confirmed`、`drifted`、`broken`、`contradicted` 或 `unchecked`）、依据，以及 0 到 100 的可信度分数。每条搜索结果和每次 `get` 都带着这个结论；修正建议只进待审队列，从不直接写进 store。详见 [Memory that stays true](../README.md#memory-that-stays-true) 和 [docs/VERIFY.md](VERIFY.md)。

## 快速上手

```bash
npm install -g stashpad
stashpad setup                  # prints the MCP settings for your agent app (generic, claude-code, vscode, codex, opencode, gemini, cline)
stashpad doctor --client        # starts the server the way your agent app does and checks it answers
```

预期输出：`client start: the server answered with 11 tools in ... ms`（客户端启动：服务器在 ... 毫秒内应答，共有 11 个工具）和 `Nothing is broken.`（一切正常，没有发现问题）。

Claude Code 用户也可以改为安装插件，它还会加上下面这些 hooks：`/plugin marketplace add laaielichter/stashpad`，然后 `/plugin install stashpad@stashpad`（或从 [ReversePort 市场](../README.md#sister-tools) 安装 `stashpad@reverseport`）。

## 为什么选 Stashpad？

- **压缩上下文之后，代理不再健忘。** 置顶的规则和最新的交接记录会在每次会话开始、以及 `/compact` 之后立刻回来。
- **你定下的规则始终摆在代理眼前。** `stashpad pin` 让少数几条关键规则出现在每份 brief 里；每次提问只拿到明确匹配的记忆，且一个会话里只给一次。
- **记忆知道代码什么时候变了。** 把记忆锚定到它的文件上，recall 就会提示 "changed since saved"（保存之后有过改动），跟着改名的文件走，并跳过对应文件已被删除的记忆。 `stashpad verify` 会拿每条记忆对照代码（文件、脚本、包、版本）和更新的记忆，给出结论和可信度分数。决策会记下为什么这么定、以及否决了什么（`stashpad decide`）。
- **不会有什么东西偷偷进了记忆。** 代理、工具和网页写来的笔记要等人确认；近似重复、密钥和隐藏文本会被拒绝。你说 "remember that …" 时，这句话只会进入待审队列，不会直接保存；`<private>` 和 `</private>` 之间的文字永远不会被存下来。
- **你能读、能改、也能一直留着。** 记忆就是带出处和日期的 Markdown 文件，放在你的项目里，愿意的话一起进 git。旧事实会被结束掉，永远不被覆盖。
- **代理到底拿到了什么，你看得见。** `stashpad shown` 列出被放到代理面前的记忆和字符数，状态行还让待审阅队列始终可见。
- **它一直能用。** 每个项目一个 store（worktree 共用），并行写入有锁，改动前先做快照，`doctor` 会指出该修什么。

## 会话的开始与结束

```bash
stashpad brief                  # short summary: pinned rules, newest memories, open handoff
stashpad recall "add a postgres migration"    # the few memories that clearly match a request (project first, then global)
stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite   # a decision with its reason
stashpad handoff leave --text "Half done: auth. Next: tests."   # a note the next session reads once
stashpad sync-agents AGENTS.md  # put the brief in a file agents already read (no MCP needed)
```

每次会话开始、以及 `/compact` 之后，置顶规则和最新的交接记录会自动回到 brief 里；会话结束前用 `stashpad handoff leave --text "..."` 留一句话，下一次会话读一次就能接着做。装了 Claude Code 插件时这些都由 hooks 自动完成：会话开始和压缩之后、每条 prompt（每条记忆每个会话只给一次）、编辑文件之前（给出锚定到该文件的记忆，决定排在前面）、编辑文件之后（指出这次编辑推翻了哪些记忆，参见 [docs/VERIFY.md](VERIFY.md)），以及压缩之前和会话结束时（自动留下交接记录，并把 "remember that …"、"from now on …"、"always …"、"never …" 这样的句子作为偏好放进待审队列）。可以用 `stashpad hooks off` 按项目暂停，参见 [docs/HOOKS.md](HOOKS.md)；代理请读 [AGENT-GUIDE.md](../AGENT-GUIDE.md)。

其余内容请看 [英文 README](../README.md)。
