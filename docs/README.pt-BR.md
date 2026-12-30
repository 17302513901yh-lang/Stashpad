Follows README version 0.9

# Stashpad

**Uma memória local para todos os agentes de IA que você usa.** Notas simples em Markdown com as fontes, uma fila de revisão para o que os agentes escrevem e verificações contra o seu código.

Um agente esquece: depois da compactação, na próxima sessão e quando você abre outro app. O Stashpad guarda o que importa em arquivos Markdown no seu projeto e devolve a qualquer agente que pedir: Claude Code, Codex, OpenCode, Cursor, VS Code, Gemini CLI, Copilot CLI e todos os outros clientes MCP, ou um agente que só tem um shell. Sem nuvem, sem conta, sem precisar de um modelo. Requer Node 20 ou mais recente. [Veja quais clientes já foram testados](TESTED-WITH.md).

**Novidade na 0.9.0: uma memória para todos os agentes do seu computador.** `stashpad connect` a coloca nos apps de agente que você tem, `stashpad sessions` encontra o que foi dito em outro app, suas regras globais chegam a todos os clientes, e a busca também pode comparar o significado com um modelo no seu próprio computador. Veja o [changelog](../CHANGELOG.md).

## Início rápido

```bash
npm install -g stashpad
stashpad connect                # finds your agent apps and shows what it would add to their settings
stashpad connect --yes          # adds it, keeps a copy of each file, and checks that the server answers
```

Você deve ver `The server answered with 11 tools.` (o servidor respondeu com 11 ferramentas). Reinicie o app do seu agente e pergunte: *"O que você lembra sobre este projeto?"*

Ele conhece 24 apps ([a lista](ANY-AGENT.md#connect-every-app-at-once)), e `stashpad connect --undo --yes` desfaz a conexão. Se algo não funcionar, `stashpad doctor --client` inicia o servidor do mesmo jeito que um app e diz o que corrigir.

Quem usa o Claude Code pode instalar o plugin, que também adiciona os hooks: `/plugin marketplace add laaielichter/stashpad` e depois `/plugin install stashpad@stashpad`. Sem MCP, qualquer agente que consiga rodar um comando pode usar `stashpad context`, `search`, `save` e `brief`.

## Por que usar o Stashpad?

- **Nada entra na memória sem você saber.** Notas de agentes, de ferramentas e da web esperam o seu sim. Cópias quase iguais, segredos e texto oculto são recusados, e o texto entre `<private>` e `</private>` nunca é guardado.
- **Suas regras continuam na frente do agente.** `stashpad pin` mantém as poucas que importam em cada resumo. Com o plugin do Claude Code, elas também voltam logo depois do `/compact`.
- **Ele sabe se uma memória ainda é verdadeira.** `stashpad verify` compara cada memória com o repositório como ele está agora (arquivos, scripts, pacotes, versões) e com memórias mais novas, e cada resultado traz um veredito e uma nota de confiança. Veja [docs/VERIFY.md](VERIFY.md).
- **Você pode ler, corrigir e guardar.** Um arquivo Markdown por memória, com fonte e datas, no seu projeto e no git, se quiser. Fatos antigos são encerrados, nunca sobrescritos.
- **As decisões guardam o motivo,** e o que foi descartado (`stashpad decide`). Problemas resolvidos guardam o que não funcionou (`stashpad solved`).
- **Você vê o que o agente recebeu.** `stashpad shown` lista as memórias que foram mostradas a ele, e `stashpad ui` é uma página local para revisar, buscar e organizar.
- **Ele continua funcionando.** Um só armazenamento por projeto (os worktrees do git o compartilham), uma trava para escritas em paralelo, snapshots antes das mudanças e [criptografia](ENCRYPTION.md) opcional.

## Início e fim de uma sessão

```bash
stashpad brief              # short summary: pinned rules, newest memories, open handoff
stashpad context "add a retry to the upload" --files src/upload.ts   # what to know before a task
stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite  # a decision with its reason
stashpad handoff leave --text "Half done: auth. Next: tests."  # a note the next session reads once
stashpad sync-agents AGENTS.md  # put the brief in a file agents already read (no MCP needed)
```

Com o plugin do Claude Code, a memória chega sozinha: no início da sessão, depois da compactação, a cada prompt e a cada arquivo. Pause os hooks por projeto com `stashpad hooks off`. O que cada hook faz: [docs/HOOKS.md](HOOKS.md). Agente: leia o [AGENT-GUIDE.md](../AGENT-GUIDE.md).

Para todo o resto, veja o [README em inglês](../README.md).
