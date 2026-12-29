// Query expansion with groups of words that mean nearly the same. A match through a synonym counts
// half as much as an exact match, so exact words still rank first. The built-in groups are small and
// general (English, Dutch, German and French). A person can add their own in <store>/synonyms.json:
//   { "groups": [["db", "database", "datastore"], ["pr", "pull request"]] }
// Only single words belong here: buildSynonymMap() relates EVERY term of an entry to every other
// member of its group, so a phrase such as "mot de passe" would also make the common word "de" a
// synonym of "password" and produce false hits (#4). Accents are folded by tokenize().
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stem, tokenize } from "./search.mjs";

export const SYNONYM_WEIGHT = 0.5;
export const TRANSLATION_WEIGHT = 0.9;
const MAX_FILE_BYTES = 64 * 1024;
export const MAX_GROUPS = 500;
export const MAX_GROUP_SIZE = 20;

export const BUILTIN_GROUPS = [
  ["password", "passwd", "credential", "wachtwoord", "sleutel", "passwort", "kennwort"],
  ["database", "db", "datastore", "datenbank"],
  ["note", "notitie", "memory", "notiz", "memoire"],
  ["delete", "remove", "forget", "verwijder", "loschen", "supprimer"],
  ["deploy", "release", "publish", "uitrollen", "uitrol", "uitgerold", "bereitstellen", "deployer"],
  ["error", "bug", "failure", "fout", "fehler", "erreur"],
  ["theme", "color", "colour", "kleur", "farbe", "couleur"],
  ["language", "taal", "sprache", "langue"],
  ["editor", "ide", "editeur"],
  ["agent", "assistant", "assistent"],
  ["secret", "geheim", "geheimnis"],
  ["windows", "macos", "linux", "platform", "platforms", "plattform", "plateforme"],
];

// English and Dutch words for the same thing in software work, so a question in one language finds a
// memory in the other. The same thing in another language says more than a word that means nearly the
// same, so these count for more (TRANSLATION_WEIGHT). Left out on purpose: words that mean something
// else in the other language or are the same in both ("map", "slot", "brand", "server", "log", "test").
export const TRANSLATIONS = [
  ["backup", "backups", "reservekopie", "reservekopieen"],
  ["restore", "recovery", "herstel", "herstellen", "terugzetten"],
  ["user", "users", "gebruiker", "gebruikers"],
  ["customer", "customers", "client", "klant", "klanten"],
  ["invoice", "invoices", "factuur", "facturen"],
  ["payment", "payments", "betaling", "betalingen"],
  ["order", "orders", "bestelling", "bestellingen"],
  ["queue", "wachtrij"],
  ["encryption", "encrypted", "encrypt", "versleuteling", "versleuteld", "versleutelen"],
  ["permission", "permissions", "rechten", "toestemming", "bevoegdheid"],
  ["settings", "setting", "configuration", "config", "instelling", "instellingen", "configuratie"],
  ["folder", "directory", "mappen"],
  ["file", "files", "bestand", "bestanden"],
  ["network", "netwerk"],
  ["connection", "verbinding", "verbindingen"],
  ["speed", "performance", "snelheid", "prestaties"],
  ["slow", "traag", "langzaam"],
  ["fast", "snel"],
  ["memory", "geheugen"],
  ["screen", "scherm", "schermen"],
  ["button", "knop", "knoppen"],
  ["image", "images", "afbeelding", "afbeeldingen"],
  ["window", "venster", "vensters"],
  ["keyboard", "toetsenbord"],
  ["search", "zoeken", "zoekfunctie", "zoekopdracht"],
  ["store", "storage", "opslag", "opslaan", "opgeslagen"],
  ["branch", "branches", "tak", "takken"],
  ["review", "beoordeling", "beoordelen", "nakijken"],
  ["approval", "approve", "approved", "goedkeuring", "goedkeuren", "goedgekeurd"],
  ["decision", "decisions", "beslissing", "beslissingen", "besluit", "besluiten"],
  ["requirement", "requirements", "eis", "eisen", "vereiste", "vereisten"],
  ["dependency", "dependencies", "afhankelijkheid", "afhankelijkheden"],
  ["library", "bibliotheek", "bibliotheken"],
  ["translation", "translate", "vertaling", "vertalen"],
  ["date", "datum"],
  ["schedule", "planning", "rooster", "gepland"],
  ["weekly", "wekelijks"],
  ["daily", "dagelijks"],
  ["monthly", "maandelijks"],
  ["night", "nightly", "nacht", "nachtelijk"],
  ["email", "mail", "mailen"],
  ["message", "messages", "bericht", "berichten"],
  ["notification", "notifications", "melding", "meldingen"],
  ["security", "secure", "beveiliging", "beveiligd", "veiligheid"],
  ["privacy", "gegevensbescherming"],
  ["license", "licence", "licentie", "licenties"],
  ["version", "versions", "versie", "versies"],
  ["account", "accounts", "gebruikersaccount"],
  ["login", "signin", "inloggen", "aanmelden"],
  ["logout", "signout", "uitloggen", "afmelden"],
  ["key", "keys", "sleutels"],
  ["expire", "expires", "expiry", "expiration", "verloopt", "verlopen", "vervalt"],
  ["limit", "limits", "limiet", "grens"],
  ["price", "prices", "pricing", "prijs", "prijzen"],
  ["cost", "costs", "kosten"],
  ["colleague", "colleagues", "collega", "collegas"],
  ["meeting", "meetings", "vergadering", "overleg"],
  ["docs", "documentation", "documentatie"],
  ["crash", "crashes", "crashed", "vastgelopen", "vastloopt", "vastlopen"],
  ["cause", "caused", "oorzaak", "veroorzaakt", "veroorzaakte"],
  ["solution", "fix", "fixed", "oplossing", "opgelost"],
  ["road", "roads", "wegen"],
  ["vehicle", "vehicles", "voertuig", "voertuigen"],
  ["airport", "vliegveld", "luchthaven"],
  ["train", "trains", "trein", "treinen"],
  ["helicopter", "helicopters", "helikopter", "helikopters"],
];

// Words of a group, as the search sees them: lowercase and stemmed. A phrase becomes several words.
function termsOfEntry(entry) {
  return tokenize(String(entry)).map(stem);
}

// Returns Map<term, Set<term>>. A multi-word entry is kept as one group member by its words.
export function buildSynonymMap(groups) {
  const map = new Map();
  for (const group of groups) {
    const members = group.map(termsOfEntry).filter((terms) => terms.length > 0);
    for (const terms of members) {
      for (const term of terms) {
        if (!map.has(term)) map.set(term, new Set());
        for (const other of members) for (const o of other) if (o !== term) map.get(term).add(o);
      }
    }
  }
  return map;
}

// Reads <store>/synonyms.json. Returns { groups, problem }. A bad file is ignored, never fatal.
export function loadStoreSynonyms(dir) {
  const path = join(dir, "synonyms.json");
  if (!existsSync(path)) return { groups: [], problem: null };
  try {
    const info = lstatSync(path);
    if (!info.isFile()) return { groups: [], problem: "synonyms.json must be a normal file, not a link" };
    if (info.size > MAX_FILE_BYTES) return { groups: [], problem: "synonyms.json is larger than 64 KB" };
    const data = JSON.parse(readFileSync(path, "utf8"));
    const raw = Array.isArray(data?.groups) ? data.groups : null;
    if (raw === null) return { groups: [], problem: 'synonyms.json needs {"groups": [[...], ...]}' };
    const groups = raw
      .slice(0, MAX_GROUPS)
      .filter((g) => Array.isArray(g) && g.length >= 2 && g.length <= MAX_GROUP_SIZE && g.every((w) => typeof w === "string"));
    const dropped = raw.length - groups.length;
    return { groups, problem: dropped > 0 ? `${dropped} group(s) ignored (each needs 2 to ${MAX_GROUP_SIZE} words)` : null };
  } catch (error) {
    return { groups: [], problem: `synonyms.json cannot be read: ${error.message}` };
  }
}

export function synonymMapFor(...dirs) {
  return buildSynonymMap([...BUILTIN_GROUPS, ...dirs.flatMap((dir) => loadStoreSynonyms(dir).groups)]);
}

let translations = null;
export function translationMap() {
  translations ??= buildSynonymMap(TRANSLATIONS);
  return translations;
}
