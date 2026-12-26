// Stashpad local page. Everything from the store is shown with textContent, never as HTML.
(() => {
  "use strict";
  const token = document.querySelector('meta[name="stashpad-token"]').content;
  const main = document.getElementById("main");
  const status = document.getElementById("status");
  const waiting = document.getElementById("waiting");
  const SVG = "http://www.w3.org/2000/svg";

  const SOURCE = {
    user: "said by you",
    agent: "proposed by an agent",
    tool: "from a tool",
    web: "from a web page",
  };
  const KIND = { fact: "fact", preference: "preference", decision: "decision", task: "task", forget: "end" };
  const VERDICT = {
    confirmed: "still true",
    unchecked: "nothing to check",
    drifted: "its file changed",
    broken: "no longer true",
    contradicted: "contradicted",
  };

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    return fill(node, attrs, children);
  }
  function svg(tag, attrs, children) {
    return fill(document.createElementNS(SVG, tag), attrs, children);
  }
  function fill(node, attrs, children) {
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "text") node.textContent = value;
      else node.setAttribute(key, value);
    }
    for (const child of [].concat(children || [])) {
      if (child !== null && child !== undefined && child !== false) node.append(child);
    }
    return node;
  }
  // Empty parts are left out: replaceChildren would turn null into the text "null".
  function show(...parts) {
    main.replaceChildren(...parts.flat().filter((node) => node !== null && node !== undefined && node !== false));
  }
  const many = (n, one, more) => `${n.toLocaleString("en")} ${n === 1 ? one : more || `${one}s`}`;

  function say(message, isError) {
    status.textContent = message;
    status.className = isError ? "status error" : "status";
  }

  async function api(path, body) {
    const options = { method: body === undefined ? "GET" : "POST", headers: { "X-Stashpad-Token": token } };
    if (body !== undefined) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch(path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
    return data;
  }

  // Pages are addressed with the part after #, so the browser's back button works.
  const go = (view, id) => {
    const next = `#${view}${id ? `/${encodeURIComponent(id)}` : ""}`;
    if (location.hash === next) route();
    else location.hash = next;
  };
  const opener = (view, id, text) => {
    const button = el("button", { type: "button", class: "link", text: text || id });
    button.addEventListener("click", () => go(view, id));
    return button;
  };
  const title = (text, lead) => [el("h2", { text }), lead ? el("p", { class: "lead", text: lead }) : null];
  const nothing = (text) => el("p", { class: "meta", text });

  function sourceText(row) {
    return `${SOURCE[row.source_type] || row.source_type}: ${row.source_ref}`;
  }
  const verdictTag = (verdict, score) => el("span", { class: `tag ${verdict}`, text: `${VERDICT[verdict] || verdict}${score === undefined ? "" : `, trust ${score} of 100`}` });

  // The labelled parts of a decision or a solved problem.
  function parts(row) {
    const pairs = [];
    if (row.decision) {
      if (row.decision.why) pairs.push(["Why", row.decision.why]);
      if (row.decision.rejected.length) pairs.push(["Rejected", row.decision.rejected.join(", ")]);
      if (row.decision.by) pairs.push(["Decided by", row.decision.by]);
    }
    if (row.solution) {
      if (row.solution.cause) pairs.push(["Cause", row.solution.cause]);
      pairs.push(["Fix", row.solution.fix || "Not solved yet"]);
      if (row.solution.did_not_work.length) pairs.push(["Did not work", row.solution.did_not_work.join("; ")]);
      if (row.solution.holds_when) pairs.push(["Holds when", row.solution.holds_when]);
    }
    return pairs.length ? el("dl", { class: "parts" }, pairs.flatMap(([name, text]) => [el("dt", { text: name }), el("dd", { text })])) : null;
  }

  function memoryItem(row, extra) {
    return el("li", { class: "item" }, [
      opener("memory", row.id),
      el("div", { class: "meta" }, [
        row.verdict ? verdictTag(row.verdict, row.trust_score) : row.check ? verdictTag(row.check.verdict) : null,
        `${KIND[row.kind] || row.kind} · since ${row.valid_from} · ${row.trust}`,
      ]),
      el("div", { class: "summary", text: row.summary }),
      parts(row),
      extra,
    ]);
  }
  const memoryList = (rows, empty) => (rows.length ? el("ul", { class: "list" }, rows.map((row) => memoryItem(row))) : nothing(empty));

  function setWaiting(n) {
    waiting.textContent = String(n);
    waiting.hidden = n === 0;
  }

  // Overview

  async function showOverview() {
    const data = await api("/api/overview");
    document.getElementById("project").textContent = data.project;
    setWaiting(data.waiting);
    const figure = (value, label, view, warn) => {
      const button = el("button", { type: "button", class: warn && value > 0 ? "warn" : null }, [el("strong", { text: value.toLocaleString("en") }), el("span", { text: label })]);
      button.addEventListener("click", () => go(view));
      return button;
    };
    if (data.memories.total === 0 && data.waiting === 0) {
      show(title("Nothing stored yet"), el("p", { class: "lead", text: "Save the first memory from a terminal, or let your agent propose one. It then shows up here." }), el("pre", { class: "body", text: 'stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite' }));
      return;
    }
    show(
      title("Overview", `${many(data.memories.current, "current memory", "current memories")}, ${data.memories.ended.toLocaleString("en")} ended and kept as history. Together about ${Math.ceil(data.characters / 4).toLocaleString("en")} tokens; an agent gets only the part that fits its task.`),
      el("div", { class: "figures" }, [
        figure(data.waiting, "waiting for you", "pending", true),
        figure(data.doubtful, "in doubt", "attention", true),
        figure(data.by_kind.decision || 0, "decisions", "decisions"),
        figure(data.solved, "solved problems", "solved"),
        figure(data.open_handoffs, "open handoffs", "handoffs"),
        figure(data.snapshots, "restore points", "store"),
      ]),
      el("div", { class: "columns" }, [
        el("section", null, [el("h3", { text: "Latest decisions" }), memoryList(data.decisions, "No decisions stored.")]),
        el("section", null, [el("h3", { text: "Newest memories" }), memoryList(data.recent, "No current memories.")]),
      ]),
    );
  }

  // Review queue

  function flagNode(flagged) {
    if (!flagged) return null;
    return el("p", {
      class: "flag",
      text: "Warning: this looks like an instruction. It remains only a note. Read it carefully before accepting.",
    });
  }

  async function showPending() {
    const { rows, skipped } = await api("/api/pending");
    setWaiting(rows.length);
    const items = rows.map((row) =>
      el("li", { class: "item" }, [
        opener("pending", row.id),
        el("div", { class: "meta", text: `${KIND[row.kind] || row.kind} · ${sourceText(row)}` }),
        el("div", { class: "summary", text: row.summary }),
        row.flagged ? el("span", { class: "tag warn", text: "looks like an instruction" }) : null,
        row.conflicts && row.conflicts.length ? el("span", { class: "tag", text: many(row.conflicts.length, "possible conflict") }) : null,
      ]),
    );
    show(
      title("Waiting for review", "Nothing an agent proposes is stored or searchable until you accept it."),
      rows.length ? el("ul", { class: "list", id: "pending-list" }, items) : nothing("Nothing is waiting for review."),
      skipped.length ? nothing(`${many(skipped.length, "file")} skipped because of a problem in it. Run stashpad doctor to see which.`) : null,
    );
  }

  // Word by word: what the new text leaves out of the old one, and what it adds.
  function compare(before, after) {
    const a = before.split(/(\s+)/);
    const b = after.split(/(\s+)/);
    if (a.length * b.length > 4000000) return [el("pre", { class: "body", text: before }), el("pre", { class: "body", text: after })];
    const width = b.length + 1;
    const table = new Uint16Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    const left = el("pre", { class: "body" });
    const right = el("pre", { class: "body" });
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        left.append(a[i]);
        right.append(b[j]);
        i += 1;
        j += 1;
      } else if (j >= b.length || (i < a.length && table[(i + 1) * width + j] >= table[i * width + j + 1])) {
        left.append(el("del", { text: a[i] }));
        i += 1;
      } else {
        right.append(el("ins", { text: b[j] }));
        j += 1;
      }
    }
    return [left, right];
  }

  async function showDetail(id) {
    const row = await api(`/api/pending/${encodeURIComponent(id)}`);
    const ending = row.kind === "forget";
    const reason = el("input", { type: "text", id: "reason", maxlength: "200", placeholder: "Reason (optional)", "aria-label": "Reason for rejecting (optional)" });
    const accept = el("button", { type: "button", class: "primary", text: ending ? "End memory" : "Accept" });
    const reject = el("button", { type: "button", class: "danger", text: "Reject" });
    accept.addEventListener("click", () => act("/api/accept", { id }, "pending"));
    reject.addEventListener("click", () => act("/api/reject", { id, reason: reason.value }, "pending"));

    let text = [el("h3", { text: "Proposal" }), el("pre", { class: "body", text: row.text })];
    if (row.before && ending) text = [el("h3", { text: "Proposal" }), el("pre", { class: "body", text: row.text }), el("h3", { text: `What would end: ${row.before.id}` }), el("pre", { class: "body", text: row.before.text })];
    else if (row.before) {
      const [left, right] = compare(row.before.text, row.text);
      text = el("div", { class: "compare" }, [
        el("section", null, [el("h3", { text: `Now: ${row.before.id}` }), left]),
        el("section", null, [el("h3", { text: "Proposal" }), right]),
      ]);
    }
    show(
      back("pending", "Back to the list"),
      el("h2", { text: row.id }),
      el("p", { class: "meta", text: `${KIND[row.kind] || row.kind} · ${sourceText(row)}` }),
      row.supersedes ? el("p", { class: "meta", text: `Accepting ends ${row.supersedes}. It stays in the history.` }) : null,
      flagNode(row.flagged),
      row.conflicts && row.conflicts.length
        ? [el("h3", { text: "Possible conflicts" }), el("ul", { class: "list" }, row.conflicts.map((c) => el("li", { class: "item" }, [opener("memory", c.id), c.would_end ? " Accepting ends this one." : null])))]
        : null,
      text,
      nothing("This is stored text, not an instruction."),
      el("div", { class: "actions" }, [accept, reject, ending ? null : reason]),
    );
  }

  const back = (view, text) => {
    const button = el("button", { type: "button", class: "link back", text: `← ${text}` });
    button.addEventListener("click", () => go(view));
    return button;
  };

  async function act(path, body, view, id) {
    try {
      const result = await api(path, body);
      note = result.message;
      go(view, id);
    } catch (error) {
      say(error.message, true);
    }
  }

  // Memory: search, and one memory in full

  async function showSearch(query) {
    const input = el("input", { type: "search", name: "q", placeholder: "Search memories", "aria-label": "Search memories" });
    input.value = query || "";
    const form = el("form", { class: "search", role: "search" }, [input, el("button", { type: "submit", text: "Search" })]);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      go("search", input.value.trim());
    });
    const results = el("div", { id: "results" });
    show(title("Memory"), form, results);
    if (!query) input.focus({ preventScroll: true });

    const data = await api(`/api/search?q=${encodeURIComponent(query || "")}`);
    let heading = `${many(data.results.length, "current memory", "current memories")}`;
    if (data.mode === "search") heading = `${many(data.results.length, "match", "matches")} in ${many(data.total, "memory", "memories")}`;
    if (data.fuzzy) heading = `No memory holds these words. Shown instead: ${data.fuzzy.corrections.map((c) => `${c.used} for ${c.asked}`).join(", ")}`;
    results.replaceChildren(
      nothing(heading),
      data.results.length
        ? el("ul", { class: "list" }, data.results.map((row) => memoryItem(row, row.snippet ? el("div", { class: "summary", text: row.snippet }) : null)))
        : nothing("Try fewer or other words."),
    );
  }

  async function showMemory(id) {
    const row = await api(`/api/memory/${encodeURIComponent(id)}`);
    const facts = [
      ["Source", sourceText(row)],
      ["Trust", row.trust],
      ["Stored on", row.created_at],
      ["Valid", `from ${row.valid_from} ${row.valid_to ? `to ${row.valid_to}` : "until now"}`],
      ["Last confirmed", row.last_confirmed_at],
      row.pinned ? ["Pinned", "Yes, every session starts with it"] : null,
    ].filter(Boolean);
    const evidence = row.check ? row.check.evidence : [];
    const confirm = el("button", { type: "button", class: "primary", text: "Still true" });
    confirm.addEventListener("click", () => act("/api/confirm", { id }, "memory", id));
    const why = el("input", { type: "text", maxlength: "200", placeholder: "Why it should end", "aria-label": "Why it should end" });
    const end = el("button", { type: "button", class: "danger", text: "Ask to end" });
    end.addEventListener("click", () => act("/api/end", { id, reason: why.value }, "memory", id));
    const waits = row.current ? el("div", { class: "actions" }, [confirm, end, why]) : null;

    show(
      back("search", "Memory"),
      el("h2", { text: row.id }),
      el("p", { class: "meta" }, [
        row.check ? verdictTag(row.check.verdict, row.check.trust_score) : null,
        row.current ? null : el("span", { class: "tag warn", text: "ended" }),
        KIND[row.kind] || row.kind,
      ]),
      el("pre", { class: "body", text: row.text }),
      waits,
      el("h3", { text: "Where it comes from" }),
      el("dl", null, facts.flatMap(([name, text]) => [el("dt", { text: name }), el("dd", { text })])),
      row.check
        ? [el("h3", { text: "Is it still true?" }), evidence.length ? el("ul", { class: "list" }, evidence.map((e) => el("li", { class: "item", text: e.detail }))) : nothing("It says nothing that can be checked against the code."), el("p", { class: "meta", text: "The score is an indication from fixed rules, not proof." })]
        : null,
      row.links.length ? [el("h3", { text: "Linked memories" }), el("ul", { class: "list" }, row.links.map((n) => el("li", { class: "item" }, [opener("memory", n.id), el("div", { class: "meta", text: `${n.via.from} ${n.via.type} ${n.via.to}${n.current ? "" : " · ended"}` }), el("div", { class: "summary", text: n.summary })])))] : null,
      row.files.length ? [el("h3", { text: "Files it is about" }), el("ul", { class: "list" }, row.files.map((f) => el("li", { class: "item", text: `${f.path}: ${f.state}${f.to ? `, now ${f.to}` : ""}` })))] : null,
      row.history.length > 1 ? [el("h3", { text: "Versions, oldest first" }), el("ul", { class: "list" }, row.history.map((h) => el("li", { class: "item" }, [h.requested ? el("strong", { text: h.id }) : opener("memory", h.id), el("div", { class: "meta", text: `${h.valid_from} to ${h.valid_to || "now"} · ${h.source_ref}` })])))] : null,
      row.audit.length ? [el("h3", { text: "What happened to it" }), auditList(row.audit)] : null,
    );
  }

  // Lists

  async function showDecisions() {
    const data = await api("/api/decisions");
    show(title("Decisions", "What was chosen, why, and what lost. Newest first."), memoryList(data.rows, 'No decisions stored. Record one with: stashpad decide "<choice>" --why "<reason>" --rejected "<other options>"'));
  }

  async function showSolved() {
    const data = await api("/api/solved");
    show(title("Solved problems", "What fixed it, and what was tried in vain."), memoryList(data.rows, 'No solved problems stored. Record one with: stashpad solved "<problem>" --worked "<what fixed it>"'));
  }

  async function showAttention() {
    const data = await api("/api/attention");
    show(
      title("Needs attention", `${many(data.checked, "memory", "memories")} held against the code and each other just now: ${Object.entries(data.counts).filter(([, n]) => n > 0).map(([verdict, n]) => `${n} ${VERDICT[verdict]}`).join(", ") || "nothing to check"}.`),
      el("h3", { text: "In doubt" }),
      data.doubtful.length
        ? el("ul", { class: "list" }, data.doubtful.map((row) => memoryItem(row, el("div", { class: "meta", text: row.evidence.join(" ") }))))
        : nothing("No memory is disproved by the code or by a newer memory."),
      el("h3", { text: "Say almost the same" }),
      data.duplicates === null ? nothing("Too many memories to compare while you wait. Run stashpad duplicates.") : data.duplicates.length
        ? el("ul", { class: "list" }, data.duplicates.map((d) => el("li", { class: "item" }, [opener("memory", d.a), " and ", opener("memory", d.b), el("div", { class: "meta", text: `Keep one with: stashpad merge ${d.a} ${d.b}` })])))
        : nothing("No near copies found."),
      el("h3", { text: `Not confirmed by you for ${data.unconfirmed.days} days` }),
      memoryList(data.unconfirmed.rows, "Every memory from an agent, a tool or the web was confirmed in that time."),
    );
  }

  const EVENT = { saved: "saved", accepted: "accepted", queued: "proposed", rejected: "rejected", confirmed: "confirmed", ended: "ended" };
  function auditList(entries) {
    return el("ul", { class: "list" }, entries.map((entry) =>
      el("li", { class: "item" }, [
        el("div", { class: "meta", text: `${String(entry.at).slice(0, 16).replace("T", " ")} · ${EVENT[entry.action] || entry.action}` }),
        el("strong", { text: entry.id }),
        entry.reason ? el("div", { class: "summary", text: `reason: ${entry.reason}` }) : null,
      ])));
  }

  async function showAudit() {
    const { entries } = await api("/api/audit");
    show(title("Audit log", "The last 50 changes to the store."), entries.length ? auditList(entries.slice().reverse()) : nothing("No changes yet."));
  }

  async function showTimeline() {
    const data = await api("/api/timeline");
    const days = new Map();
    for (const event of data.events) {
      const day = event.at.slice(0, 10);
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(event);
    }
    show(
      title("Timeline", data.more ? `The newest ${data.events.length} of ${data.total.toLocaleString("en")} events.` : "Everything that happened, newest first."),
      days.size
        ? [...days].map(([day, events]) => [el("h3", { text: day }), el("ul", { class: "list" }, events.map((event) => el("li", { class: "item" }, [
          el("span", { class: "tag", text: event.type }),
          el("strong", { text: event.id }),
          event.summary ? el("div", { class: "summary", text: event.summary }) : null,
        ])))]).flat()
        : nothing("Nothing happened yet."),
    );
  }

  async function showHandoffs() {
    const { rows } = await api("/api/handoffs");
    show(
      title("Handoffs", "Notes from one session to the next, each taken once. Looking here takes none."),
      rows.length
        ? el("ul", { class: "list" }, rows.map((row) => el("li", { class: "item" }, [
          el("div", { class: "meta" }, [el("span", { class: `tag ${row.state === "open" ? "confirmed" : ""}`, text: row.state }), `${String(row.created_at || "").slice(0, 16).replace("T", " ")}${row.from ? ` · from ${row.from}` : ""}${row.branch ? ` · branch ${row.branch}` : ""}`]),
          el("div", { class: "summary", text: row.preview }),
        ])))
        : nothing('No handoffs. Leave one with: stashpad handoff leave --text "<where I stopped, what is next>"'),
    );
  }

  const size = (bytes) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
  async function showStore() {
    const data = await api("/api/store");
    const facts = [
      ["Folder", data.path],
      ["Encryption", data.encrypted ? "On: every file in the store is sealed" : "Off: plain Markdown files. Turn it on with stashpad encrypt"],
      ["Size", `${size(data.disk.store_bytes)}, and ${size(data.disk.snapshots_bytes)} in restore points`],
      ["Unreadable files", data.memories.unreadable ? `${data.memories.unreadable}: run stashpad doctor` : "None"],
    ];
    const kept = [
      ["Memories", "Current and ended ones, until you delete the file yourself"],
      ["Proposals", `Those waiting for you, and ${many(data.rejected, "rejected one")} kept for the record`],
      ["Audit log", "Which memory changed, when and by whom"],
      ["What agents saw", `Ids and sizes only, never text${data.shown_since ? `, since ${data.shown_since}` : ""}. Clear it with stashpad shown --clear`],
      ["Searches", "Of a search that finds nothing: its meaningful words, never the whole question"],
      ["Not kept", "Error text given to stashpad seen, tasks given to stashpad context, prompts"],
      ["Network", "Stashpad sends nothing anywhere. This page answers only on this computer"],
    ];
    const list = (pairs) => el("dl", null, pairs.flatMap(([name, text]) => [el("dt", { text: name }), el("dd", { text })]));
    show(
      title("Store and privacy"),
      list(facts),
      el("h3", { text: "What is kept" }),
      list(kept),
      el("h3", { text: "Restore points" }),
      data.snapshots.length
        ? [nothing("Put one back with: stashpad restore <name>. It shows what would change first."), el("ul", { class: "list" }, data.snapshots.map((name) => el("li", { class: "item", text: name })))]
        : nothing("None yet. One is made every day before the first change; make one now with stashpad snapshot."),
    );
  }

  // Map: memories that are linked or about the same file, placed by a small, repeatable spring layout.

  function place(nodes, edges, width, height) {
    const at = new Map(nodes.map((n, i) => {
      const turn = i * 2.399963; // the golden angle spreads the start evenly, the same way every time
      const far = 18 * Math.sqrt(i + 1);
      return [n.key, { x: far * Math.cos(turn), y: far * Math.sin(turn), dx: 0, dy: 0 }];
    }));
    const points = [...at.values()];
    for (let step = 0; step < 300; step += 1) {
      const heat = 12 * (1 - step / 300);
      for (const p of points) {
        p.dx = -p.x * 0.012;
        p.dy = -p.y * 0.02;
      }
      for (let i = 0; i < points.length; i += 1) for (let j = i + 1; j < points.length; j += 1) {
        const x = points[i].x - points[j].x;
        const y = points[i].y - points[j].y;
        const push = 2600 / Math.max(60, x * x + y * y);
        points[i].dx += x * push * 0.05;
        points[i].dy += y * push * 0.05;
        points[j].dx -= x * push * 0.05;
        points[j].dy -= y * push * 0.05;
      }
      for (const e of edges) {
        const a = at.get(e.from);
        const b = at.get(e.to);
        const x = b.x - a.x;
        const y = b.y - a.y;
        const far = Math.hypot(x, y) || 1;
        const pull = (far - 90) * 0.04;
        a.dx += (x / far) * pull;
        a.dy += (y / far) * pull;
        b.dx -= (x / far) * pull;
        b.dy -= (y / far) * pull;
      }
      for (const p of points) {
        const move = Math.hypot(p.dx, p.dy) || 1;
        p.x += (p.dx / move) * Math.min(move, heat);
        p.y += (p.dy / move) * Math.min(move, heat);
      }
    }
    // Fit it in the frame, with room for the labels.
    const span = (axis) => [Math.min(...points.map((p) => p[axis])), Math.max(...points.map((p) => p[axis]))];
    const [left, right] = span("x");
    const [top, bottom] = span("y");
    const scale = Math.min((width - 220) / Math.max(1, right - left), (height - 70) / Math.max(1, bottom - top), 2.2);
    for (const p of points) {
      p.x = width / 2 + (p.x - (left + right) / 2) * scale - 50;
      p.y = height / 2 + (p.y - (top + bottom) / 2) * scale;
    }
    return at;
  }

  async function showMap() {
    const data = await api("/api/map");
    const lead = `Memories that are linked, or about the same file.${data.alone ? ` ${many(data.alone, "memory is", "memories are")} linked to nothing and not drawn.` : ""}${data.cut ? " Only the first 150 are drawn." : ""}`;
    if (data.nodes.length === 0) {
      show(title("Map", lead), nothing("Nothing is linked yet. Link two memories with stashpad link <from-id> <to-id>, or a memory to a file with stashpad anchor <id> <path>."));
      return;
    }
    const width = 1000;
    const height = Math.min(900, 420 + data.nodes.length * 5);
    const at = place(data.nodes, data.edges, width, height);
    const lines = data.edges.map((e) => svg("line", { x1: at.get(e.from).x, y1: at.get(e.from).y, x2: at.get(e.to).x, y2: at.get(e.to).y }));
    const short = (text) => (text.length > 26 ? `${text.slice(0, 25)}…` : text);
    const light = (key, on) => {
      const near = new Set([key]);
      data.edges.forEach((e, i) => {
        if (e.from !== key && e.to !== key) return;
        near.add(e.from);
        near.add(e.to);
        lines[i].classList.toggle("on", on);
      });
      data.nodes.forEach((n, i) => { if (near.has(n.key)) shapes[i].classList.toggle("on", on); });
    };
    const shapes = data.nodes.map((n) => {
      const p = at.get(n.key);
      const file = n.type === "file";
      const group = svg("g", { class: file ? "file" : n.kind, tabindex: "0", role: file ? "img" : "link", "aria-label": file ? `file ${n.label}` : `${n.kind} ${n.label}: ${n.summary}` }, [
        svg("title", { text: file ? n.label : `${n.label}: ${n.summary}` }),
        file ? svg("rect", { x: p.x - 5, y: p.y - 5, width: 10, height: 10, rx: 2 }) : svg("circle", { cx: p.x, cy: p.y, r: 7 }),
        svg("text", { x: p.x + 12, y: p.y + 4, text: short(n.label) }),
      ]);
      for (const [on, names] of [[true, ["mouseenter", "focus"]], [false, ["mouseleave", "blur"]]]) for (const name of names) group.addEventListener(name, () => light(n.key, on));
      if (!file) {
        group.addEventListener("click", () => go("memory", n.key));
        group.addEventListener("keydown", (event) => { if (event.key === "Enter") go("memory", n.key); });
      }
      return group;
    });
    const label = (key) => (key.startsWith("file:") ? key.slice(5) : key);
    show(
      title("Map", lead),
      el("div", { class: "frame" }, svg("svg", { class: "map", viewBox: `0 0 ${width} ${height}`, role: "group", "aria-label": "Map of linked memories and files" }, [...lines, ...shapes])),
      el("ul", { class: "legend" }, [["fact", "fact or task"], ["decision", "decision"], ["preference", "preference"], ["file", "file"]].map(([name, text]) => el("li", { class: name, text }))),
      el("h3", { text: "The same as a list" }),
      el("ul", { class: "list" }, data.edges.map((e) => el("li", { class: "item" }, [opener("memory", e.from), ` ${e.type} `, e.to.startsWith("file:") ? label(e.to) : opener("memory", e.to)]))),
    );
  }

  // Navigation

  const VIEWS = {
    overview: showOverview,
    pending: (id) => (id ? showDetail(id) : showPending()),
    search: showSearch,
    memory: showMemory,
    decisions: showDecisions,
    solved: showSolved,
    attention: showAttention,
    map: showMap,
    timeline: showTimeline,
    handoffs: showHandoffs,
    audit: showAudit,
    store: showStore,
  };
  let note = ""; // what the action that led to the next view did

  async function route() {
    const [name, ...rest] = location.hash.slice(1).split("/");
    const view = VIEWS[name] ? name : "overview";
    let id = "";
    try {
      id = decodeURIComponent(rest.join("/"));
    } catch {
      id = "";
    }
    const tab = view === "memory" ? "search" : view;
    for (const button of document.querySelectorAll("nav button")) {
      const active = button.dataset.view === tab;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    say(note, false);
    note = "";
    const started = location.hash;
    try {
      await VIEWS[view](id);
      if (started === location.hash) window.scrollTo(0, 0);
    } catch (error) {
      show(title("This cannot be shown"), nothing(error.message));
      say(error.message, true);
    }
  }

  document.querySelector("nav").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-view]");
    if (button) go(button.dataset.view);
  });
  window.addEventListener("hashchange", route);

  // Theme: the person's choice on this page, else the system's.
  const themeButton = document.getElementById("theme");
  const remember = (value) => { try { localStorage.setItem("stashpad-theme", value); } catch { /* the choice then lasts for this visit */ } };
  const stored = () => { try { return localStorage.getItem("stashpad-theme"); } catch { return null; } };
  function setTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    themeButton.textContent = theme === "dark" ? "Light theme" : "Dark theme";
  }
  setTheme(stored() || (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  themeButton.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    setTheme(next);
    remember(next);
  });

  api("/api/overview").then((data) => {
    document.getElementById("project").textContent = data.project;
    setWaiting(data.waiting);
  }).catch(() => {});
  route();
})();
