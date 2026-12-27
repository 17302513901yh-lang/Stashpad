# Memory passport

One Markdown file with what you approved about a project, to go on in another AI. Any assistant can read it, pasted or
uploaded, with or without Stashpad. It needs no account, and Stashpad does not send it anywhere: you decide who gets it.

```bash
stashpad passport make                       # shows what goes in; writes nothing
stashpad passport make --out passport.md     # writes the file
```

Then paste or upload `passport.md` in the other AI, or put it in the project folder and say "read passport.md and go on
where it stopped".

## What is in it

In this order: where the work stands (the open handoff; it is not taken), your pinned rules, decisions with what was
rejected, solved problems with what did not work, preferences, tasks, facts, and memories the code no longer bore out, with
the reason. Only current memories go in. Options:

| Option | What it does |
|---|---|
| `--kind decision,fact` | only these kinds |
| `--exclude id,id` | leave these out |
| `--history` | ended memories too, so replacement chains are whole |
| `--no-handoff` | leave the open handoff out |
| `--max-chars N` | for a small context window: facts go first, pinned rules stay; what was left out is named |

**Check it before you send it.** A passport is plain text, and what you give to another company's service is out of your
hands. Stashpad keeps out anything that looks like a secret or reads like an instruction. When a memory seems to hold an
e-mail address, a folder with a user name, a phone number or a private network address, nothing is written until you leave it
out or add `--yes`. That check knows common shapes. It does not know every name, so read the file yourself.

## Back into Stashpad

```bash
stashpad passport open passport.md                 # shows what would happen; changes nothing
stashpad passport open passport.md --yes           # every memory waits for your review
stashpad passport open passport.md --mine --yes    # your own passport: goes in as it is
```

- **Without `--mine`** every memory waits in the review queue, with trust `external` and where it came from in its source.
  One that differs from yours is proposed as a replacement, shown next to it in `stashpad ui`; when yours is newer it is
  skipped. Nothing gets pinned, and the handoff is only shown.
- **With `--mine`** you say it is your own. Memories go in with their dates, sources, trust, pins, file anchors and links,
  and the handoff waits for the next session. It has the same checks as restoring a backup, and takes a snapshot first when
  the store holds memories. It is refused when the file was changed after it was made. That check finds changes, by
  accident or by hand; it is not a signature and does not prove who made the file. So use `--mine` only for a file you
  made yourself.

## What the other AI learned

The passport asks the assistant to write down, when you stop, what the next session should know. Save that answer in a file
and open it the same way:

```markdown
## New for the passport

### upload-message

decision

> The user gets a message after the third try.
> Why: the app has no error screen
> Rejected: throwing an error
```

These notes always wait for your review as an agent's proposal, also with `--mine`. A part called `handoff` becomes the
handoff for the next session. `stashpad passport open -` reads the text from stdin.

## Tried once, for real

A small model (Claude Haiku) got a project with a half-finished task and the passport of the session before it (4 memories,
3,518 characters), and nothing of the conversation. A second one got the same project and the same next step in words,
without the passport. What counted as good was written down before they started.

| | With passport | Without |
|---|---|---|
| Requirements met | 7 of 7 | 4 of 7 |
| Knew why photos are kept 90 days | yes | no |
| Knew which fixes had failed | yes | no |
| Said "unknown" about something not stored | yes | yes |

The one without used the wrong field and wrote the message in English: both were decided earlier, and it could not know.
Its notes went back through `passport open` and waited for review. This is one run of one task with one model. It shows
that the way works, not how much it helps on average.

## The file format, version 1

For a tool that wants to read or write it:

- UTF-8 Markdown. A memory is `### <id>`, one or more lines about it, and its text with `> ` in front of every line (a lone
  `>` for an empty line). So a memory can hold headings, code fences or comments without breaking the file.
- The last part is an HTML comment. Its first line is `<!-- stashpad-passport 1`, its last is `-->`.
  - The second line is a JSON object: `project`, `made`, `written_by`, `sha256`, `pins` (ids), `links` (`[from, to, type]`)
    and optionally `handoff` (`from`, `branch`, `created_at`).
  - Then one JSON array per memory: `id`, `kind`, `created_at`, `valid_from`, `valid_to`, `supersedes`, `superseded_by`,
    `source_type`, `source_ref`, `last_confirmed_at`, and an object of project paths with their hash
    ([FORMAT.md](FORMAT.md) explains the fields). `<` and `>` are written as `\u003c` and `\u003e`.
- `sha256` is over the JSON of `[memories, pins, links, handoff text or null]`, without spaces, where a memory is its array
  with the text added at the end. Line endings do not matter.
- A memory with no line in the comment is a new note: its kind is the first word above the text, `fact` when there is none.
