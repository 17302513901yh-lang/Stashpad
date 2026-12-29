# Decision: word search by default, search by meaning when a person switches it on

Status: decided in December 2026. It replaces "no vector search for now", whose two conditions were met: queries that
fail because the words differ, on record, and a model that runs locally without a runtime dependency.

## What was measured

40 notes (`stashpad eval`), its 33 questions that share words with the note, and 32 questions in other words, written
before any run. The model is a small, old, English one (Universal Sentence Encoder Lite), so a lower bound.

| | first place | in the top three |
|---|---|---|
| 33 questions with shared words, words only | 33 | 33 |
| the same, with meaning | 33 | 33 |
| 32 questions in other words, words only | 4 | 4 |
| the same, with meaning | 9 | 15 |

So word search alone misses most questions that share no word with the note, and a model finds about half of them back.
The 32 questions were written by the maintainers on 40 short notes: a sign of the direction, not a
benchmark. The two weights below were also chosen on these questions, so new questions can do a little worse.

## What was decided

- Off by default. Stashpad still has no runtime dependency, ships no model and makes no network call.
- `stashpad meaning --on` uses an embedding model on this computer over the `/v1/embeddings` address that Ollama, LM Studio
  and llama.cpp share. Only a loopback address is taken, so no memory leaves the computer.
- It is a setting of the computer, not of a project, so a cloned repository cannot switch it on.
- The words lead. Meaning adds at most 0.8 of the best word score, and 0.35 when one memory holds every word asked for.
- There is always a closest memory, also when none is about the question. At most four memories without a shared word are
  added, marked `meaning: true`. The prompt hook does not use it: what is put in front of an agent unasked must match clearly.
- No answer from the model, or too late: the words stand alone, and the answer says so.
- Vectors are kept outside the project, under a hash of the text; for an encrypted store only in memory.

## Not done

- A hosted embedding service. It would send every memory to another company.
- A vector index. Comparing a question with a few thousand vectors takes milliseconds.
