Follows README version 0.9

# Stashpad

**Společná paměť pro všechny vaše AI agenty přímo ve vašem počítači.** Stashpad ukládá poznámky do projektu jako soubory ve formátu Markdown. U každé poznámky vidíte, odkud pochází a zda stále odpovídá kódu. O tom, co se z návrhů agentů uloží, rozhodujete vy.

Na práci můžete navázat i v nové relaci, po zkrácení kontextu nebo v jiné aplikaci. Stashpad podporuje Claude Code, Codex, OpenCode, Cursor, VS Code, Gemini CLI, Copilot CLI i další klienty MCP. Použít ho může i agent, který má k dispozici jen příkazovou řádku. Potřebujete Node.js 20 nebo novější. Obejdete se bez cloudu, účtu i jazykového modelu.

## Rychlý start

V adresáři projektu spusťte první dva příkazy. Třetí spusťte, pokud s navrženými změnami souhlasíte.

```bash
npm install -g stashpad
stashpad connect                # vyhledá aplikace a ukáže navržené změny nastavení
stashpad connect --yes          # zálohuje soubory, upraví nastavení a ověří, že server odpovídá
```

Při prvním úspěšném připojení se zobrazí `The server answered with 11 tools.` (Server odpověděl a nabídl 11 nástrojů.) Restartujte aplikaci a položte agentovi otázku *„Co si pamatuješ o tomto projektu?“*

Stashpad rozpozná [24 aplikací](ANY-AGENT.md#connect-every-app-at-once). Připojení zrušíte příkazem `stashpad connect --undo --yes`. Pokud aplikaci v seznamu nenajdete, `stashpad setup` vypíše nastavení pro ruční připojení. Při potížích `stashpad doctor --client` spustí server stejně jako klient a poradí, co opravit.

V aplikaci Claude Code si můžete nainstalovat i plugin, který agentovi automaticky připomíná důležité poznámky. Zadejte `/plugin marketplace add laaielichter/stashpad` a potom `/plugin install stashpad@stashpad`. V [katalogu ReversePort](../README.md#sister-tools) ho najdete jako `stashpad@reverseport`.

## Proč používat Stashpad?

- **Navážete tam, kde jste skončili.** Plugin pro Claude Code vrátí agentovi stručný přehled na začátku relace i hned po zkrácení kontextu příkazem `/compact`.
- **Důležitá pravidla zůstanou po ruce.** Připnutá pravidla se objeví v každém přehledu. Ke konkrétnímu zadání plugin přidá jen poznámky, které s ním přímo souvisejí.
- **Poznáte, co už neplatí.** Příkaz `stashpad verify` porovná poznámky s aktuálním kódem a novějšími záznamy. U každého výsledku vyhledávání uvidíte závěr kontroly i míru důvěryhodnosti poznámky.
- **Návrhy schvalujete vy.** Poznámky od agentů, z nástrojů a z webu čekají na vaše schválení. Stashpad odmítá téměř shodné záznamy, přístupové údaje a skrytý text. Obsah mezi `<private>` a `</private>` neukládá.
- **Zachováte si historii projektu.** Každá poznámka má vlastní soubor, který můžete upravit a verzovat v Gitu. U rozhodnutí dohledáte důvody i zamítnuté možnosti, u vyřešených problémů i to, co nezabralo.
- **Vidíte, co agent dostal.** Příkaz `stashpad shown` vypíše, které poznámky se agentovi zobrazily. V místním webovém rozhraní můžete poznámky vyhledávat a schvalovat návrhy.
- **Každý projekt má vlastní úložiště.** Pracovní stromy stejného repozitáře ho sdílejí. Zámek brání souběžným zápisům a před změnami se ukládá snímek stavu. Můžete zapnout i [šifrování](ENCRYPTION.md).

## Začátek a konec relace

Na začátku si příkazem `stashpad brief` zobrazíte připnutá pravidla, nejnovější poznámky a informaci, zda na vás čeká vzkaz. Pokud práci přebíráte, vyzvedněte si vzkaz příkazem `stashpad handoff claim`. Každý vzkaz lze převzít jen jednou.

Na konci nechte vzkaz pro další relaci. V tomto příkladu je rozpracované ověřování uživatelů a dalším krokem jsou testy.

```bash
stashpad handoff leave --text "Half done: auth. Next: tests."
```

Před zkrácením kontextu a na konci relace plugin pro Claude Code automaticky zanechá vzkaz s názvem větve a seznamem souborů, jejichž změny ještě nejsou v commitu. Podrobnosti najdete v [popisu automatických akcí](HOOKS.md) a v [příručce pro agenty](../AGENT-GUIDE.md).

Další informace najdete v [anglickém README](../README.md).
