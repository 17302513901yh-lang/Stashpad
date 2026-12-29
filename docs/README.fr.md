Follows README version 0.6

# Stashpad

**Une mémoire locale pour les agents de programmation. Stashpad fournit un serveur MCP et une interface en ligne de commande pour enregistrer des notes Markdown avec leurs sources, les soumettre à validation et les retrouver.**

Stashpad fonctionne avec Claude Code, Codex, OpenCode, Cursor, VS Code, Gemini CLI et les autres clients MCP. Il fonctionne aussi avec de simples commandes et un bloc `AGENTS.md`. Il suffit d’avoir Node.js 20 ou une version ultérieure. Stashpad fonctionne en local, sans modèle ni autre dépendance.

## Démarrage rapide

```bash
npm install -g stashpad
stashpad setup                  # affiche la configuration MCP de votre client
stashpad doctor --client        # démarre le serveur comme le ferait votre client et vérifie qu’il répond
```

Le diagnostic doit afficher `client start: the server answered with 11 tools in ... ms` (le serveur a répondu et annoncé 11 outils) et `Nothing is broken.` (aucun problème détecté).

Avec Claude Code, vous pouvez installer le plugin pour activer aussi les hooks. Lancez `/plugin marketplace add laaielichter/stashpad`, puis `/plugin install stashpad@stashpad`. Le plugin est également disponible sous le nom `stashpad@reverseport` dans le [catalogue ReversePort](../README.md#sister-tools).

## Pourquoi Stashpad ?

- **Retrouvez le contexte après sa condensation.** Les règles épinglées et la dernière note de passation reviennent au début de chaque session et juste après `/compact`.
- **Gardez vos règles à portée de l’agent.** `stashpad pin` inclut les règles essentielles dans chaque résumé. Pour chaque requête, l’agent reçoit uniquement les notes clairement pertinentes. Chaque note est présentée au plus une fois par session.
- **Vérifiez les notes quand le code évolue.** Associez une note à ses fichiers. La recherche signale `changed since saved` (modifié depuis l’enregistrement), suit les fichiers renommés et ignore les notes dont les fichiers ont disparu. `stashpad verify` compare chaque note au code et aux notes plus récentes, puis donne un verdict et un score de confiance. `stashpad decide` conserve la justification d’une décision et les options écartées.
- **Validez les propositions avant leur enregistrement.** Les notes issues des agents, des outils et du Web attendent votre validation. Stashpad refuse les quasi-doublons, les secrets et le texte masqué. Une phrase comme « remember that … » rejoint la file de révision. Stashpad exclut le texte entre `<private>` et `</private>`.
- **Relisez, corrigez et conservez les notes.** Chaque note est un fichier Markdown avec une source et des dates. Vous pouvez versionner ces fichiers avec Git. Quand une information cesse d’être valable, Stashpad conserve l’ancienne note et indique quand elle a pris fin.
- **Voyez ce que l’agent a reçu.** `stashpad shown` indique les notes présentées et le nombre de caractères. La ligne d’état affiche la file de révision.
- **Gardez un stockage fiable.** Chaque projet a son propre espace de stockage, partagé entre ses worktrees. Un verrou coordonne les écritures simultanées, des instantanés précèdent les modifications et `doctor` indique les problèmes à corriger.

## Début et fin de session

```bash
stashpad brief                  # résumé bref avec les règles épinglées, les notes récentes et la passation en attente
stashpad recall "add a postgres migration"    # notes pertinentes du projet, puis de l’espace global
stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite   # décision et justification
stashpad handoff leave --text "Half done: auth. Next: tests."   # note que la prochaine session lira une fois
stashpad sync-agents AGENTS.md  # inscrit le résumé dans un fichier que les agents lisent déjà
```

Avec le plugin Claude Code, les hooks réinjectent le résumé au début de la session et après la condensation du contexte. Avant la condensation et à la fin de la session, ils laissent une note de passation qui indique la branche et les fichiers non validés. Pour le fonctionnement des hooks, consultez [HOOKS.md](HOOKS.md). Si vous configurez un agent, consultez [AGENT-GUIDE.md](../AGENT-GUIDE.md).

Pour la documentation complète, consultez le [README en anglais](../README.md).
