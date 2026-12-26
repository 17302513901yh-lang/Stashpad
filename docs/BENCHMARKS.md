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

## Results

### LoCoMo, retrieval only

`stashpad eval --dataset locomo10.json --format locomo`, 1,981 questions over 10 conversations (5,882 turns), no model.
The file is `data/locomo10.json` from the LoCoMo authors' repository; it is not part of Stashpad.

| | Hit@1 | Hit@5 | Hit@10 | Recall@10 | MRR |
|---|---|---|---|---|---|
| 0.6.4 | 0.327 | 0.563 | 0.649 | 0.593 | 0.428 |
| after the ranking change | 0.400 | 0.646 | 0.724 | 0.666 | 0.502 |

The settings were chosen on the first five conversations only. The last five were scored once, at the end:

| Last five conversations (984 questions) | Hit@1 | Hit@5 | Recall@10 | MRR |
|---|---|---|---|---|
| 0.6.4 | 0.314 | 0.547 | 0.579 | 0.416 |
| after the ranking change | 0.398 | 0.642 | 0.660 | 0.499 |
| 0.6.4, one typing mistake put in each question | 0.256 | 0.465 | 0.508 | 0.346 |
| after, the same mistakes | 0.369 | 0.617 | 0.631 | 0.472 |

What is still weak: questions whose answer is spread over several turns (category 1, Hit@5 0.557) and questions that
need knowledge from outside the conversation (category 3, Hit@5 0.370). Word search alone will not fix those.

### Stashpad's own question set

`npm run eval:search` runs a fixed set of 1,370 questions over 300 made-up memories, half of them in Dutch, per kind of
question. This project wrote the questions and the word groups they lean on, so it shows what a change did; it does not
say how good search is on your notes. The half that was not looked at while changing the search:

| Kind of question | Questions | Hit@5, 0.6.4 | Hit@5, now |
|---|---|---|---|
| the memory's own words | 150 | 1.000 | 1.000 |
| a whole question | 150 | 1.000 | 1.000 |
| one typing mistake | 148 | 0.838 | 1.000 |
| Dutch compound asked as separate words | 75 | 0.147 | 0.800 |
| the other language, words Stashpad knows | 90 | 0.278 | 0.444 |
| the other language, words it does not know | 60 | 0.417 | **0.083** |
| no memory answers it (share that got no result) | 12 | 0.333 | 1.000 |

One row got worse. When the subject is a word Stashpad has no translation for, memories in the language of the question
about the same subject now come first, and the one in the other language drops out of the top five. A group of your own
fixes that for your words: `stashpad synonym add warehouse magazijn`.

### Context for a task: how much for how many characters

`npm run eval:context` asks the same set as tasks to `stashpad context` and counts whether the one memory that is needed
is in the block. All 300 memories together are 19,040 characters. The half that was not looked at:

| Kind of task | Tasks | In it, 500 characters | In it, 1,000 | In it, 3,000 | Characters given at 3,000 (mean) |
|---|---|---|---|---|---|
| a whole question | 150 | 1.000 | 1.000 | 1.000 | 1,358 |
| one typing mistake | 148 | 0.959 | 1.000 | 1.000 | 984 |
| Dutch compound as separate words | 75 | 0.800 | 0.813 | 0.827 | 709 |
| the other language | 90 | 0.367 | 0.522 | 0.589 | 757 |
| nothing stored answers it (nothing given) | 12 | 1.000 | 1.000 | 1.000 | 153 |

Every task here needs one memory, and the memories are short. A real task needs several, so read this as "the budget is
spent on the right thing", not as a saving you will see in your own project. Whether an agent then does the task better
has not been measured.
