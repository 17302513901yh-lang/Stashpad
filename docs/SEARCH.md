# How search ranks

What `stashpad search` and the MCP tools do with your words, and why a memory ends up where it does.

Search is BM25 over the words of each memory (synonyms count half), with no model and no index on disk. The rest is added on top, all from fixed rules:

- **Your subject counts, your grammar hardly does.** In "what is the timeout of the review page" the words "what is the of" count for little, and a memory that shares only those is not a match. Two words that stand side by side in the question and in the memory count a bit extra.
- **Typing mistakes and other forms.** A word no memory has, next to words they do have, also finds the closest words in the store ("the postgress backup", "deployment" for "deploy"): one mistake in a short word, two in a long one, never in a word with a number in it.
- **Dutch and English.** Words that are written as one are found by their parts and the other way round (`factuur export` and `factuurexport`), and common software words are linked across the two languages (`encryption`, `versleuteling`). Other words need a group of your own: `stashpad synonym add`.
- **The matching line.** A result shows its first line as `summary`; when another line matches better it also carries that line as `snippet`, and `snippet_terms` names the matched words. `--max-chars N` (`max_chars` over MCP) keeps the results within a character budget: whole results are left out from the end, and the answer says how many.
- **Use.** The word score is multiplied by a small factor from what the store already knows: the latest feedback (`helpful` up to +0.2, `stale` x0.8, `wrong` x0.6), how often the memory was opened by id (up to +0.1), and for agent, tool and web memories how long ago a person confirmed them (after 90 days it fades, to x0.85 after a year). A person's own memories do not fade, and a pinned memory is never lowered or pushed off the page. `--explain` shows every matched word with its weight and rarity, the word score, the factor and its reasons.
- **A fuzzy fallback.** When no memory holds any of the words asked for, Stashpad looks for the store's own words that are close to them (typing mistakes, a shared prefix, or for a long word shared letter trigrams: `postgress`, `authentification`) and for words the store nearly always uses together with those. Such results are marked `fuzzy`, with what was asked and what was used, and the search still counts as a miss in `stashpad misses`. Recall never uses the fallback.
- **Meaning, only when you switch it on.** With `stashpad meaning --on` a model on your own computer compares the meaning of the question with that of each memory, and blends that with the word score. A memory found by meaning alone is marked. See [the README](../README.md#search-by-meaning) and [how it was measured](decisions/vectors.md).

Scores on public benchmarks are in [BENCHMARKS.md](BENCHMARKS.md), including what got worse.
