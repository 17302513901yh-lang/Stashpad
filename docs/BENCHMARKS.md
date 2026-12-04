# Retrieval scores on public benchmarks

`stashpad eval` runs Stashpad's own fixed checks. With `--dataset` it scores Stashpad's search on a benchmark file
that you supply:

```bash
stashpad eval --dataset longmemeval_s.json --json
stashpad eval --dataset locomo10.json --format locomo --limit 200
stashpad eval --dataset my-questions.jsonl
```

Stashpad ships no benchmark data and downloads none. Get the file from its authors and mind its license.

## What is measured, and what is not

Retrieval only. A question counts as found when a passage the dataset marks as evidence is among the top results
of Stashpad's search. No language model is called, there is no generated answer and no LLM judge.

So these numbers are **not** the question-answering accuracy that papers and other memory tools report for the same
benchmarks. Those scores come from a model that answers with the retrieved text and a second model that grades the
answer; they depend on both models and on the prompts. Do not put a number from here next to one of those. What you
can compare is the same command on the same file, between Stashpad versions or between your own setups.

The report says exactly how it was made:

| Field | Meaning |
|---|---|
| `dataset` | file name, size and SHA-256 of the file you gave, so a score can be traced to one exact file |
| `questions` | how many were in the file, how many were scored, and why the rest were skipped |
| `store` | how many haystacks and passages were written, as how many memories, and how many parts the store refused |
| `metrics.hit_at_k` | share of questions with at least one evidence passage in the top k (k = 1, 3, 5, 10) |
| `metrics.recall_at_k` | share of a question's evidence passages in the top k, averaged over questions |
| `metrics.mrr` | 1 / rank of the first evidence passage (0 when it is not in the top 10), averaged over questions |
| `by_type` | the same per question type |

The same file gives the same report every time: there is no clock, random number or model in it.

## How it runs

Each haystack is written to a temporary store, in the normal memory file format, and searched with the same search
the command line and the agent tools use. The temporary store is removed afterwards; your own store is never read.

- A passage longer than one memory may be (4000 characters) is cut into parts. A part that is found counts for its
  passage; a passage is counted once.
- A part the store would refuse (it looks like a secret, or holds invisible characters) is left out and counted in
  `store.passages_refused_parts`.
- Questions without evidence passages (for example abstention questions) or whose evidence is not in their
  haystack are skipped and counted, not scored as misses.

## Formats

- **`longmemeval`**: the LongMemEval JSON files. Each question has its own haystack of chat sessions
  (`haystack_sessions`, `haystack_session_ids`); a passage is one session; the evidence is `answer_session_ids`. The
  question type comes from `question_type`.
- **`locomo`**: the LoCoMo JSON file. Each sample is one conversation with many questions; a passage is one
  dialogue turn (`dia_id`); the evidence is each question's `evidence` list. The type is `category-<n>`.
- **`jsonl`**: Stashpad's own plain form, for your own questions. One object per line, one shared haystack:

  ```json
  {"id": "note-1", "text": "The team deploys every Tuesday."}
  {"question": "when do we deploy", "gold": ["note-1"], "type": "schedule"}
  ```

Without `--format` the format is taken from the file: `.jsonl`, or the field names of the JSON. A file over 400 MB is
refused; use a smaller split. `--limit N` scores only the first N usable questions.
