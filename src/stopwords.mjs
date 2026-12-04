// Words that say nothing about the subject of a request, in English and Dutch.
// STOP_WORDS are function words ("what", "should", "with", "deze", "moet"): key-term extraction drops
// them, so two memories or a prompt and a memory never count as alike because they share grammar.
// WEAK_WORDS are the generic words of a request to an agent ("file", "folder", "change", "bestand"):
// they stay key terms, but recall counts them at a quarter and never accepts a match on them alone.
// Plain lists, no model. Words shorter than four letters are not listed: key terms are four or more.
export const STOP_WORDS = [
  // English
  "about", "above", "after", "again", "against", "also", "although", "always", "among", "another", "anybody",
  "anyone", "anything", "anyway", "around", "because", "been", "before", "being", "below", "between", "both",
  "cannot", "could", "does", "doing", "done", "down", "during", "each", "either", "else", "even", "ever",
  "every", "everyone", "everything", "from", "further", "going", "gonna", "have", "having", "hello", "here",
  "hers", "herself", "himself", "however", "into", "itself", "just", "later", "less", "like", "many", "maybe",
  "more", "most", "much", "must", "myself", "never", "none", "nothing", "often", "okay", "once", "only", "onto",
  "other", "others", "ought", "ours", "ourselves", "over", "perhaps", "please", "quite", "rather", "really",
  "same", "shall", "should", "since", "some", "somebody", "someone", "something", "sometimes", "somewhere",
  "still", "such", "than", "thank", "thanks", "that", "their", "theirs", "them", "themselves", "then", "there",
  "these", "they", "this", "those", "though", "through", "thus", "together", "under", "until", "upon", "very",
  "well", "were", "what", "whatever", "when", "whenever", "where", "whether", "which", "while", "whom", "whose",
  "will", "with", "within", "without", "would", "yeah", "your", "yours", "yourself", "yourselves",
  // Dutch
  "aangaande", "aldus", "alle", "alleen", "alles", "alsjeblieft", "altijd", "andere", "anders", "bedankt",
  "behalve", "beide", "beiden", "bent", "bijna", "bijvoorbeeld", "binnen", "boven", "daar", "daarin", "daarmee",
  "daarna", "daarom", "daarvan", "deze", "dezelfde", "doen", "doet", "door", "echter", "eens", "eerder",
  "eigenlijk", "elke", "enige", "enkele", "erin", "ermee", "erop", "ervan", "eveneens", "gaan", "gaat", "geen",
  "geweest", "gewoon", "graag", "haar", "hadden", "hallo", "hebben", "hebt", "heeft", "hele", "hier", "hierbij",
  "hierin", "hierna", "hoewel", "iemand", "iets", "immers", "inmiddels", "jezelf", "jouw", "jullie", "komen",
  "komt", "konden", "kunnen", "kunt", "maar", "mezelf", "mijn", "misschien", "moest", "moesten", "moet",
  "moeten", "mogen", "naar", "nadat", "niet", "niets", "nooit", "omdat", "onder", "ongeveer", "onze", "sinds",
  "soms", "steeds", "tegen", "terwijl", "toch", "toen", "totdat", "tussen", "vaak", "vanaf", "veel", "verder",
  "volgens", "voor", "vooral", "voordat", "waar", "waarin", "waarom", "waarop", "wanneer", "waren", "weer",
  "welk", "welke", "werd", "werden", "wezen", "wiens", "wilde", "willen", "wilt", "worden", "wordt", "zelf",
  "zelfs", "zich", "zichzelf", "zijn", "zoals", "zodat", "zonder", "zouden", "zullen", "zult",
];

export const WEAK_WORDS = [
  // English
  "answer", "best", "better", "change", "check", "code", "create", "currently", "directory", "example", "file",
  "find", "first", "folder", "give", "good", "help", "issue", "know", "last", "look", "make", "need", "next",
  "problem", "project", "question", "read", "repo", "repository", "right", "show", "stuff", "sure", "take",
  "tell", "thing", "time", "today", "update", "used", "using", "want", "work", "write", "wrong",
  // Dutch
  "aanpassen", "antwoord", "bestand", "beter", "checken", "ding", "eerste", "gebruiken", "geven", "goed",
  "helpen", "keer", "kijken", "laatste", "lezen", "maken", "nemen", "nieuw", "nodig", "probleem", "schrijven",
  "tonen", "vandaag", "veranderen", "vinden", "volgende", "voorbeeld", "vraag", "werk", "weten", "zeggen",
];
