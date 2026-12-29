Follows README version 0.6

# Stashpad

**Buen trabajo. Vale la pena recordarlo.**

**Memoria local para cualquier agente de código con IA: un servidor MCP y una CLI que guardan notas sencillas en Markdown con sus fuentes, una cola de revisión y búsqueda.**

Funciona con Claude Code, Codex, OpenCode, Cursor, VS Code, Gemini CLI y otros clientes MCP, o sin MCP (comandos normales y bloques `AGENTS.md`). Sin modelo, sin nube, sin dependencias: Node 20 o posterior.

**Novedad en 0.6.0: memoria comprobada contra el código.** `stashpad verify` contrasta cada memoria con el repositorio tal como está ahora y le da un veredicto (`confirmed`, `drifted`, `broken`, `contradicted` o `unchecked`), las pruebas y una puntuación de confianza de 0 a 100. El veredicto acompaña cada resultado de búsqueda y cada `get`, y las correcciones van a la cola de revisión, nunca directamente al almacén. Consulta [Memory that stays true](../README.md#memory-that-stays-true) y [docs/VERIFY.md](VERIFY.md).

## Inicio rápido

```bash
npm install -g stashpad
stashpad setup              # prints the MCP settings for your agent app (generic, claude-code, vscode, codex, opencode, gemini, cline)
stashpad doctor --client    # starts the server the way your agent app does and checks it answers
```

Se espera: `client start: the server answered with 11 tools in ... ms` (el servidor respondió con 11 herramientas en ... ms) y `Nothing is broken.` (nada está roto).

Quien usa Claude Code puede instalar el plugin en su lugar, que además añade los hooks de abajo: `/plugin marketplace add laaielichter/stashpad` y luego `/plugin install stashpad@stashpad` (o `stashpad@reverseport` desde [el marketplace ReversePort](../README.md#sister-tools)).

## ¿Por qué Stashpad?

- **Tu agente deja de olvidar después de la compactación.** Las reglas fijadas y el traspaso más reciente vuelven al inicio de cada sesión y justo después de `/compact`.
- **Las reglas que defines se mantienen frente al agente.** `stashpad pin` mantiene unas pocas reglas importantes en cada resumen; cada prompt solo recibe las memorias que coinciden claramente, una vez por sesión.
- **Memoria que sabe cuándo cambió el código.** Vincula una memoria a su archivo y recall dirá "changed since saved" (cambió desde que se guardó), seguirá los archivos renombrados y omitirá las memorias cuyo archivo ya no existe. `stashpad verify` contrasta cada memoria con el código (archivos, scripts, paquetes, versiones) y con memorias más recientes, y le da un veredicto y una puntuación de confianza. Las decisiones guardan por qué se tomaron y qué se descartó (`stashpad decide`).
- **Nada entra a la memoria sin que lo sepas.** Las notas del agente, de herramientas y de la web esperan a una persona; las casi duplicadas, los secretos y el texto oculto se rechazan. Si dices "remember that …", la frase se propone para revisión, no se guarda sola; el texto entre `<private>` y `</private>` nunca se almacena.
- **Puedes leerla, corregirla y conservarla.** Las memorias son archivos Markdown con fuentes y fechas, en tu proyecto, en git si quieres. Los hechos viejos se cierran, nunca se sobrescriben.
- **Ves lo que recibió el agente.** `stashpad shown` muestra qué memorias se le dieron al agente y cuántos caracteres, y la línea de estado mantiene visible la cola de revisión.
- **Sigue funcionando.** Un solo almacén por proyecto (los worktrees comparten el mismo almacén), bloqueos para escritores en paralelo, instantáneas antes de los cambios y `doctor`, que dice qué hay que corregir.

## Inicio y fin de una sesión

```bash
stashpad brief              # short summary: pinned rules, newest memories, open handoff
stashpad recall "add a postgres migration"  # the few memories that clearly match a request (project first, then global)
stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite  # a decision with its reason
stashpad handoff leave --text "Half done: auth. Next: tests."  # a note the next session reads once
stashpad sync-agents AGENTS.md  # put the brief in a file agents already read (no MCP needed)
```

Con el plugin de Claude Code, estos comandos se ejecutan como hooks: al iniciar la sesión y después de la compactación, en cada prompt (cada memoria una vez por sesión), antes de editar un archivo (las memorias vinculadas a ese archivo, primero las decisiones), después de editarlo (las memorias que el archivo editado ahora desmiente; consulta [docs/VERIFY.md](VERIFY.md)) y antes de la compactación y al final de la sesión (el traspaso automático incluye la rama y los archivos sin confirmar; una sesión que se cerró de forma inesperada se detecta cuando empieza la siguiente sesión). Estos dos últimos también ponen en la cola de revisión, como preferencia, una frase como "remember that …", "from now on …", "always …" o "never …". Pausa los hooks por proyecto con `stashpad hooks off`; añade `stashpad setup claude-code --status-line` para la línea de estado. Consulta [docs/HOOKS.md](HOOKS.md). Agente: lee [AGENT-GUIDE.md](../AGENT-GUIDE.md).

Para todo lo demás, consulta el [README en inglés](../README.md).
