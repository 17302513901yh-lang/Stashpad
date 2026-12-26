// A fixed set of questions for Stashpad's search: 300 made-up memories about 30 parts of a made-up
// product (half in English, half in Dutch) and about 1,250 questions, each with the one memory that
// answers it. The same set every time: the only randomness is a seeded one, for the typing mistakes.
//
// What it is for: seeing at once what a change to the search did, per kind of question. What it is not:
// a measure of how good search is on real notes. This project wrote both the questions and the word
// groups they lean on, so the cross-language scores in particular say "the known words work", no more.
// For an outside measure use `stashpad eval --dataset` with LoCoMo or LongMemEval (docs/BENCHMARKS.md).
//
// The parts are split in two halves: "dev" to look at while changing the search, "held" to report.

// [id, English words, Dutch words, Dutch compound, are the words in the built-in groups?]
const PARTS = [
  ["invoice-export", "invoice export", "factuur export", "factuurexport", true],
  ["payment-check", "payment check", "betaling controle", "betalingscontrole", true],
  ["customer-screen", "customer screen", "klanten scherm", "klantenscherm", true],
  ["password-reset", "password reset", "wachtwoord reset", "wachtwoordreset", true],
  ["backup-job", "backup job", "reservekopie taak", "reservekopietaak", true],
  ["order-queue", "order queue", "bestellingen wachtrij", "bestellingenwachtrij", true],
  ["user-import", "user import", "gebruikers import", "gebruikersimport", true],
  ["image-viewer", "image viewer", "afbeelding viewer", "afbeeldingviewer", true],
  ["message-service", "message service", "berichten dienst", "berichtendienst", true],
  ["settings-page", "settings page", "instellingen pagina", "instellingenpagina", true],
  ["license-server", "license server", "licentie server", "licentieserver", true],
  ["translation-tool", "translation tool", "vertaling tool", "vertalingtool", true],
  ["price-table", "price table", "prijzen tabel", "prijzentabel", true],
  ["train-planner", "train planner", "trein planner", "treinplanner", true],
  ["network-monitor", "network monitor", "netwerk monitor", "netwerkmonitor", true],
  ["vehicle-simulator", "vehicle simulator", "voertuigen simulator", "voertuigensimulator", true],
  ["notification-center", "notification center", "meldingen centrum", "meldingencentrum", true],
  ["storage-cleaner", "storage cleaner", "opslag opruimer", "opslagopruimer", true],
  ["warehouse-scanner", "warehouse scanner", "magazijn scanner", "magazijnscanner", false],
  ["recipe-parser", "recipe parser", "recept parser", "receptparser", false],
  ["weather-widget", "weather widget", "weerbericht widget", "weerberichtwidget", false],
  ["bicycle-tracker", "bicycle tracker", "fiets tracker", "fietstracker", false],
  ["garden-sensor", "garden sensor", "tuin sensor", "tuinsensor", false],
  ["bridge-model", "bridge model", "bruggen model", "bruggenmodel", false],
  ["school-portal", "school portal", "leerlingen portaal", "leerlingenportaal", false],
  ["hospital-roster", "hospital roster", "ziekenhuis dienstlijst", "ziekenhuisdienstlijst", false],
  ["harbour-camera", "harbour camera", "haven camera", "havencamera", false],
  ["museum-audio", "museum tour", "rondleiding museum", "museumrondleiding", false],
  ["bakery-till", "bakery till", "bakkerij kassa", "bakkerijkassa", false],
  ["farm-drone", "farm drone", "boerderij drone", "boerderijdrone", false],
];

// [id, memory in English, memory in Dutch, words asked in English, in Dutch, question in English, in Dutch]
const ASPECTS = [
  ["storage", "The PART keeps its data in Postgres.", "De PART bewaart de gegevens in Postgres.", "Postgres", "Postgres", "is the data of the PART in Postgres", "staan de gegevens van de PART in Postgres"],
  ["port", "The PART listens on port 48N.", "De PART luistert op poort 48N.", "port", "poort", "which port does the PART listen on", "op welke poort luistert de PART"],
  ["timeout", "A call to the PART stops after N seconds without an answer: the timeout.", "Een aanroep van de PART stopt na N seconden zonder antwoord: de timeout.", "timeout", "timeout", "what is the timeout of the PART", "wat is de timeout van de PART"],
  ["backup", "The PART gets a backup every night at 02:N.", "De PART krijgt elke nacht om 02:N een reservekopie.", "backup", "reservekopie", "when is the backup of the PART made", "wanneer wordt de reservekopie van de PART gemaakt"],
  ["review", "Changes to the PART need approval from two people.", "Wijzigingen aan de PART hebben goedkeuring van twee mensen nodig.", "approval", "goedkeuring", "how much approval does a change to the PART need", "hoeveel goedkeuring heeft een wijziging aan de PART nodig"],
  ["license", "The PART is released under the Apache license.", "De PART wordt uitgebracht onder de licentie van Apache.", "license", "licentie", "under which license is the PART", "onder welke licentie valt de PART"],
  ["crash", "The PART crashed on empty input; the cause was a missing null check.", "De PART is vastgelopen op lege invoer; de oorzaak was een ontbrekende null controle.", "crash cause", "vastgelopen oorzaak", "what was the cause of the crash in the PART", "wat was de oorzaak dat de PART was vastgelopen"],
  ["encryption", "All traffic of the PART uses encryption with TLS 1.3.", "Al het verkeer van de PART gebruikt versleuteling met TLS 1.3.", "encryption", "versleuteling", "which encryption does the PART use", "welke versleuteling gebruikt de PART"],
  ["limit", "The PART has a limit of N requests per minute.", "De PART heeft een limiet van N verzoeken per minuut.", "limit", "limiet", "what is the limit of the PART", "wat is de limiet van de PART"],
  ["meeting", "The weekly meeting about the PART is on Thursday.", "De wekelijkse vergadering over de PART is op donderdag.", "meeting", "vergadering", "when is the meeting about the PART", "wanneer is de vergadering over de PART"],
];

// Nothing in the set answers these; they share no subject word with it.
const ABSENT = [
  "who won the chess tournament", "volcano eruption iceland", "wie bakt de lekkerste pannenkoeken", "violin sonata tuning", "elephant migration route",
  "hoe hoog is de eiffeltoren", "marathon training shoes", "zwembad openingstijden", "astronaut spacewalk", "how do penguins sleep",
  "wanneer valt pasen", "guitar chords", "sushi restaurant", "tennis racket strings", "origami dragon", "schaatsen op natuurijs", "camel desert crossing",
  "poetry festival", "kapper afspraak", "lighthouse keeper", "saxophone reed", "wie schreef de aanslag", "glacier hiking boots", "tulpenbollen planten",
];

const DAY = "2026-10-01";

export function searchSet() {
  let state = 2026;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  // One mistake in one of the longer words: a letter left out, doubled, or two swapped.
  const mistyped = (text) => {
    const words = text.split(" ");
    const long = words.map((w, i) => [w, i]).filter(([w]) => /^[a-z]{6,}$/i.test(w));
    const [word, index] = long[Math.floor(random() * long.length)] ?? [null, -1];
    if (word === null) return null;
    const at = 1 + Math.floor(random() * (word.length - 2));
    const kind = Math.floor(random() * 3);
    let wrong = word.slice(0, at) + word.slice(at + 1);
    if (kind === 1) wrong = word.slice(0, at) + word[at] + word.slice(at);
    if (kind === 2 && word[at] !== word[at + 1]) wrong = word.slice(0, at) + word[at + 1] + word[at] + word.slice(at + 2);
    words[index] = wrong;
    return words.join(" ");
  };
  const memories = [];
  const questions = [];
  PARTS.forEach(([part, en, nl, joined, known], p) => {
    ASPECTS.forEach(([aspect, textEn, textNl, wordsEn, wordsNl, askEn, askNl], a) => {
      const id = `m${p * ASPECTS.length + a}`; // says nothing about the subject: search reads ids too
      const dutch = (p + a) % 2 === 1;
      const text = (dutch ? textNl.replace("PART", joined) : textEn.replace("PART", en)).replace("N", String(10 + ((p * 7 + a) % 50)));
      memories.push({ id, text });
      const half = p % 2 === 0 ? "dev" : "held";
      const ask = (type, query) => {
        if (query) questions.push({ type, half, query, gold: id });
      };
      // In the memory's own language: words, a whole question, a typing mistake.
      ask("words", dutch ? `${joined} ${wordsNl}` : `${en} ${wordsEn}`);
      ask("question", (dutch ? askNl : askEn).replace("PART", dutch ? joined : en));
      ask("typo", mistyped(dutch ? `${joined} ${wordsNl}` : `${en} ${wordsEn}`));
      // Dutch: the parts of the compound as separate words.
      if (dutch) ask("compound", `${nl} ${wordsNl}`);
      // In the other language.
      ask(known ? "other language" : "other language, unknown words", dutch ? `${en} ${wordsEn}` : `${nl} ${wordsNl}`);
    });
  });
  for (const [i, query] of ABSENT.entries()) questions.push({ type: "no answer", half: i % 2 === 0 ? "dev" : "held", query, gold: null });
  return { memories, questions };
}

export function memoryMeta(id) {
  return { id, kind: "fact", created_at: DAY, valid_from: DAY, valid_to: null, supersedes: null, superseded_by: null, source_type: "user", source_ref: "search set", trust: "user-stated", last_confirmed_at: DAY };
}

// Runs the questions through search (query) -> [ids, best first]. Per type: Hit@1, Hit@5, MRR@10; for
// questions without an answer the share that got no result.
export function scoreSet(questions, search) {
  const sums = new Map();
  for (const q of questions) {
    if (!sums.has(q.type)) sums.set(q.type, { questions: 0, hit1: 0, hit5: 0, mrr: 0, silent: 0 });
    const sum = sums.get(q.type);
    const ids = search(q.query);
    sum.questions += 1;
    if (ids.length === 0) sum.silent += 1;
    const place = q.gold === null ? -1 : ids.slice(0, 10).indexOf(q.gold);
    if (place === 0) sum.hit1 += 1;
    if (place >= 0 && place < 5) sum.hit5 += 1;
    if (place >= 0) sum.mrr += 1 / (place + 1);
  }
  const share = (n, of) => Math.round((n / of) * 1000) / 1000;
  return Object.fromEntries([...sums].map(([type, s]) => [type, type === "no answer"
    ? { questions: s.questions, no_result: share(s.silent, s.questions) }
    : { questions: s.questions, hit_at_1: share(s.hit1, s.questions), hit_at_5: share(s.hit5, s.questions), mrr: share(s.mrr, s.questions) }]));
}
