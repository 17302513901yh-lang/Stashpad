Follows README version 0.4

# Stashpad

**Gute Arbeit. Es lohnt sich, sie festzuhalten.**

**Lokaler Speicher für jeden KI-Coding-Agenten: ein MCP-Server und eine CLI, die einfache Markdown-Notizen mit Quellen, eine Review-Warteschlange und eine Suche aufbewahren.**

Funktioniert mit Claude Code, Codex, OpenCode, Cursor, VS Code, Gemini CLI und jedem anderen MCP-Client, oder ganz ohne MCP (einfache Befehle und ein `AGENTS.md`-Block). Kein Modell, keine Cloud, keine Abhängigkeiten: Node 20 oder neuer.

## Schnellstart

```bash
npm install -g stashpad
stashpad setup                  # prints the MCP settings for your agent app (generic, claude-code, vscode, codex, opencode)
stashpad doctor --client        # starts the server the way your agent app does and checks it answers
```

Erwartet: `client start: the server answered with 8 tools in ... ms` (der Server antwortete mit 8 Tools in ... ms) und `Nothing is broken.` (nichts ist kaputt).

Wer Claude Code nutzt, kann stattdessen das Plugin installieren, das auch die Hooks unten hinzufügt: `/plugin marketplace add laaielichter/stashpad` und dann `/plugin install stashpad@stashpad` (oder `stashpad@reverseport` aus dem [ReversePort-Marketplace](../README.md#sister-tools)).

## Warum Stashpad?

- **Dein Agent vergisst nach der Kompaktierung nichts mehr.** Angeheftete Regeln und die neueste Übergabe sind zu Beginn jeder Sitzung und direkt nach `/compact` wieder da.
- **Regeln, die du festlegst, bleiben vor dem Agenten.** `stashpad pin` hält die wenigen Regeln, die zählen, in jedem Briefing; jeder Prompt bekommt nur die Erinnerungen, die eindeutig zu ihm passen, einmal pro Sitzung.
- **Ein Speicher, der merkt, wenn sich der Code weiterbewegt hat.** Verankere eine Erinnerung an ihre Dateien, und recall sagt "changed since saved", folgt einer umbenannten Datei und überspringt eine Erinnerung, deren Dateien weg sind. Entscheidungen behalten, warum sie getroffen wurden und was unterlegen ist (`stashpad decide`).
- **Nichts landet hinter deinem Rücken im Speicher.** Notizen von Agenten, Tools und aus dem Web warten auf einen Menschen; Beinahe-Kopien, Geheimnisse und versteckter Text werden abgelehnt.
- **Du kannst ihn lesen, korrigieren und behalten.** Erinnerungen sind Markdown-Dateien mit Quelle und Datumsangaben, in deinem Projekt, auf Wunsch in git. Alte Fakten werden beendet, nie überschrieben.
- **Du siehst, was der Agent bekommen hat.** `stashpad shown` listet auf, welche Erinnerungen dem Agenten vorgelegt wurden und wie viele Zeichen, und eine Statuszeile hält die Review-Warteschlange im Blick.
- **Es läuft einfach weiter.** Ein Speicher pro Projekt (Worktrees teilen ihn sich), ein Lock für parallele Schreiber, Snapshots vor Änderungen, `doctor`, das sagt, was zu reparieren ist.

## Anfang und Ende einer Sitzung

```bash
stashpad brief                  # short summary: pinned rules, newest memories, open handoff
stashpad recall "add a postgres migration"    # the few memories that clearly match a request (project first, then global)
stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite   # a decision with its reason
stashpad handoff leave --text "Half done: auth. Next: tests."   # a note the next session reads once
stashpad sync-agents AGENTS.md  # put the brief in a file agents already read (no MCP needed)
```

Mit dem Claude-Code-Plugin laufen diese als Hooks: beim Sitzungsstart und nach der Kompaktierung, bei jedem Prompt (jede Erinnerung einmal pro Sitzung) und vor der Kompaktierung und am Sitzungsende (eine automatische Übergabe mit Branch und nicht committeten Dateien; eine abgestürzte Sitzung wird beim nächsten Start bemerkt). Pausiere sie pro Projekt mit `stashpad hooks off`; füge `stashpad setup claude-code --status-line` für eine Statuszeile hinzu. Siehe [docs/HOOKS.md](HOOKS.md). Agenten: siehe [AGENT-GUIDE.md](../AGENT-GUIDE.md).

Alles Weitere findest du im [englischen README](../README.md).
