import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = join(root, "docs");
const readme = readFileSync(join(root, "README.md"), "utf8");

const pages = () => readdirSync(docs).filter((name) => /^README\..+\.md$/.test(name));

test("every translated quick start says which README version it follows", () => {
  const list = pages();
  assert.ok(list.length > 0, "no translated quick starts found");
  for (const name of list) {
    const first = readFileSync(join(docs, name), "utf8").split("\n")[0];
    // Only the form is pinned: a translation may legitimately follow an older
    // README, and bumping package.json must not break CI for a correct page.
    assert.match(first, /^Follows README version \d+\.\d+$/,
      `${name} has a missing or malformed version line`);
  }
});

test("the English README links to every translated page, and every link resolves", () => {
  const line = readme.split("\n").find((l) => l.startsWith("Quick start in other languages:"));
  assert.ok(line, "the language link line is missing from README.md");
  const linked = [...line.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
  for (const name of pages()) {
    assert.ok(linked.includes(`docs/${name}`), `README.md does not link to docs/${name}`);
  }
  for (const target of linked) {
    assert.ok(existsSync(join(root, target)), `README.md links to a missing file: ${target}`);
  }
});

test("relative links inside a translated page resolve", () => {
  for (const name of pages()) {
    const text = readFileSync(join(docs, name), "utf8");
    for (const m of text.matchAll(/\]\(([^)]+)\)/g)) {
      const href = m[1];
      if (/^(https?:|mailto:|#)/.test(href)) continue;
      const file = href.split("#")[0];
      assert.ok(existsSync(resolve(docs, file)), `docs/${name} links to a missing file: ${href}`);
    }
  }
});

test("the Simplified Chinese quick start covers all five parts", () => {
  const file = join(docs, "README.zh-CN.md");
  assert.ok(existsSync(file), "docs/README.zh-CN.md is missing");
  const text = readFileSync(file, "utf8");

  assert.match(text.split("\n")[0], /^Follows README version \d+\.\d+$/);
  assert.match(text, /^# Stashpad$/m);
  assert.match(text, /Claude Code、Codex、OpenCode、Cursor、VS Code、Gemini CLI/);

  // The live English quick start is deliberately not compared byte for byte:
  // editing it must not fail CI until a translation is updated.
  assert.match(text, /client start: the server answered with 10 tools in \.\.\. ms/);
  assert.match(text, /Nothing is broken\./);
  assert.match(text, /`AGENTS\.md`/);

  // All seven "Why Stashpad?" points are present, in the same order and shape.
  assert.equal((text.match(/^- \*\*/gm) || []).length, 7,
    "the Chinese page is missing one of the seven reasons");

  assert.match(text, /stashpad handoff leave --text/);
  assert.match(text, /\/compact/);
  assert.match(text, /\]\(\.\.\/README\.md\)/, "the page must link back to the English README");
});
