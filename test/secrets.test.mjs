import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimHandoff, listHandoffs } from "../src/handoff.mjs";
import { handoffText, runHook } from "../src/hooks.mjs";
import { findSecrets, isSecretName, localSecretValues, looksSecretValue, redactSecrets, resetLocalSecrets } from "../src/security.mjs";
import { saveMemory } from "../src/store.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-secret-")), "s");
// Fake values, put together at run time so no file in the repository holds a key-shaped string.
const fake = (...parts) => parts.join("");
const AZ = "abcdefghijklmnopqrstuvwxyz";

test("more provider key shapes are refused", () => {
  const samples = {
    "Anthropic API key": fake("sk-", "ant-api03-", AZ),
    "Stripe restricted key": fake("rk_", "live_", "ABCDEFGHIJKLMNOP1234"),
    "Stripe webhook secret": fake("whsec_", AZ),
    "GitLab token": fake("glpat-", "ABCDEFGHIJKLMNOPQRST12"),
    "npm token": fake("npm_", AZ, "0123456789"),
    "Hugging Face token": fake("hf_", AZ, "ABCDE"),
    "Google OAuth access token": fake("ya29", ".", "a0AfH6SMB", AZ),
    "SendGrid API key": fake("SG", ".", "abcdefghijklmnopqr", ".", AZ),
    "Slack webhook URL": fake("https://hooks", ".slack.com/services/", "T0123ABC/B0456DEF/", AZ),
    "connection string with a password": "redis://default:" + "hunter22hunter" + "@cache.internal:6379",
    "password on a command line": "mysql -u root -p" + "S3cretPass db",
    "password in a sentence": "for the record my password is " + "Tr0ub4dor&3x",
  };
  for (const [name, sample] of Object.entries(samples)) {
    assert.ok(findSecrets(`note: ${sample} here`).includes(name), `${name}: ${findSecrets(sample)}`);
  }
  assert.ok(findSecrets("curl -u bob:" + "pa55word https://example.org").includes("password on a command line"));
  assert.ok(findSecrets("start it with --password=" + "Sup3rSecret").length > 0);
});

test("temporary AWS keys, Google client secrets and age keys are refused in a sentence and masked in a handoff", () => {
  // Made-up values built from parts; the lengths follow the published formats (ASIA + 16, GOCSPX- + 28, age bech32 + 58).
  const samples = {
    "AWS temporary access key": fake("ASIA", "ABCDEFGHIJKLMNOP"),
    "Google OAuth client secret": fake("GOCSPX-", "Ab3dE6gH9jK2mN5pQ8sT1vW4xZ7c"),
    "age secret key": fake("AGE-SECRET-KEY-1", "QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L".repeat(2).slice(0, 58)),
  };
  for (const [name, sample] of Object.entries(samples)) {
    assert.ok(findSecrets(`note: ${sample} here`).includes(name), `${name}: ${findSecrets(sample)}`);
    const masked = redactSecrets(`Call it with ${sample} today`);
    assert.equal(masked.text, "Call it with [REDACTED] today", name);
    assert.equal(masked.count, 1, name);
    assert.deepEqual(findSecrets(masked.text), [], name);
  }
  for (const near of [
    fake("ASIA", "abcdefghijklmnop"),                       // real keys use capital letters only
    fake("ASIA", "ABCDEFGHIJKLMNO"),                        // one character short
    "AsiaABCDEFGHIJKLMNOP",                                 // a word, not a key
    fake("GOCSPX-", "shortValue12345"),                     // too short to be a client secret
    fake("gocspx-", "Ab3dE6gH9jK2mN5pQ8sT1vW4xZ7c"),         // lowercase prefix
    fake("AGE-SECRET-KEY-1", "QPZRY9X8GF2TVDW0S3JN"),       // an age-looking id that is too short
    fake("age-secret-key-1", "QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L".repeat(2).slice(0, 58)),
  ]) {
    assert.deepEqual(findSecrets(`note: ${near} here`), [], near);
  }
});

test("Shopify, Square, Twilio and Mailgun keys are refused in a sentence and masked in a handoff", () => {
  // Made-up values built from parts; the lengths follow each provider's published format.
  const samples = {
    "Shopify access token": fake("shpat_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6"),
    "Square access token": fake("sq0atp-", "Ab3dE6gH9jK2mN5pQ8sT1v"),
    "Twilio API key": fake("SK", "0123456789abcdef0123456789abcdef"),
    "Mailgun API key": fake("key-", "0123456789abcdef0123456789abcdef"),
  };
  for (const [name, sample] of Object.entries(samples)) {
    assert.ok(findSecrets(`note: ${sample} here`).includes(name), `${name}: ${findSecrets(sample)}`);
    const masked = redactSecrets(`Call it with ${sample} today`);
    assert.equal(masked.text, "Call it with [REDACTED] today", name);
    assert.equal(masked.count, 1, name);
    assert.deepEqual(findSecrets(masked.text), [], name);
  }
  for (const near of [
    fake("shpat_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5"),       // one character short
    fake("shpat_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q"),     // one character too long
    fake("shpat", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6"),       // missing underscore
    fake("sq0atp-", "Ab3dE6gH9jK2mN5pQ8sT1"),                // one character short
    fake("sq0atp-", "Ab3dE6gH9jK2mN5pQ8sT1vW"),              // one character too long
    fake("SQ0ATP-", "Ab3dE6gH9jK2mN5pQ8sT1v"),               // uppercase prefix
    fake("SK", "0123456789abcdef0123456789abcde"),           // one character short
    fake("sk", "0123456789abcdef0123456789abcdef"),          // lowercase prefix
    "SK" + "g".repeat(32),                                   // non-hex body
    fake("key-", "0123456789abcdef0123456789abcde"),         // one character short
    fake("key-", "0123456789abcdef0123456789abcdef0"),       // one character too long
    fake("KEY-", "0123456789abcdef0123456789abcdef"),        // uppercase prefix
  ]) {
    assert.deepEqual(findSecrets(`note: ${near} here`), [], near);
  }
});

test("Vault, Terraform and Doppler tokens are refused in a sentence and masked in a handoff", () => {
  const samples = {
    "HashiCorp Vault token": fake("hvs.", "Ab12Cd34Ef56Gh78Ij90KlMn"),
    "Terraform API token": fake("Ab12Cd34Ef56Gh", ".atlasv1.", "Ab12Cd34Ef56Gh78Ij90KlMnOpQrStUvWxYz0123456789AbCdEfGhIjKlMnOpQrStUv"),
    "Doppler personal token": fake("dp.pt.", "Ab12Cd34Ef56Gh78Ij90KlMnOpQrStUvWxYz0123"),
  };
  for (const [name, sample] of Object.entries(samples)) {
    assert.ok(findSecrets(`note: ${sample} here`).includes(name), `${name}: ${findSecrets(sample)}`);
    const masked = redactSecrets(`Deploy using ${sample} today`);
    assert.equal(masked.text, "Deploy using [REDACTED] today", name);
    assert.equal(masked.count, 1, name);
    assert.deepEqual(findSecrets(masked.text), [], name);
  }
  // A token may end in "-": nothing of it may stay behind.
  for (const sample of [fake("hvs.", "Ab12Cd34Ef56Gh78Ij90KlM", "-"), fake("Ab12Cd34Ef56Gh", ".atlasv1.", "Ab12Cd34Ef".repeat(6), "-")]) {
    assert.equal(redactSecrets(`Deploy using ${sample} today`).text, "Deploy using [REDACTED] today");
  }
  for (const near of [
    fake("hvs.", "shortToken123"),
    fake("myhvs.", "Ab12Cd34Ef56Gh78Ij90KlMn"),
    fake("short", ".atlasv1.", "Ab12Cd34Ef56Gh78Ij90KlMnOpQrStUvWxYz0123456789AbCdEfGhIjKlMnOpQrStUv"),
    fake("Ab12Cd34Ef56Gh", ".atlasv1.", "tooShortSuffix12345"),
    fake("dp.pt.", "tooShort1234567890"),
    fake("mydp.pt.", "Ab12Cd34Ef56Gh78Ij90KlMnOpQrStUvWxYz0123"),
  ]) {
    assert.deepEqual(findSecrets(`note: ${near} here`), [], near);
  }
});

test("ordinary text about passwords, ports and placeholders is not flagged", () => {
  for (const plain of [
    "The password is required on the sign-up form.",
    "Our password is stored as a bcrypt hash, never in plain text.",
    "docker run -p8080:80 app starts the web server.",
    "mysql -p asks for the password interactively.",
    "Pass it as --password $DB_PASS from the environment.",
    "Use --password <your-password> in the example.",
    "Fork_live_updates is a feature flag name.",
  ]) {
    assert.deepEqual(findSecrets(plain), [], plain);
  }
});

test("values this computer holds in secret-named variables are refused, without being stored or shown", () => {
  const value = fake("zq8", "-local-", "value-77Kx");
  process.env.STASHPAD_TEST_SERVICE_TOKEN = value;
  process.env.STASHPAD_TEST_AUTHOR_NAME = "Somebody Example";
  resetLocalSecrets();
  try {
    const dir = fresh();
    assert.throws(
      () => saveMemory(dir, { id: "leak", kind: "fact", text: `Call the service with ${value} as the header.`, sourceType: "user", sourceRef: "t" }),
      (error) => /STASHPAD_TEST_SERVICE_TOKEN/.test(error.message) && !error.message.includes(value),
    );
    saveMemory(dir, { id: "ok", kind: "fact", text: "Somebody Example reviews the release notes.", sourceType: "user", sourceRef: "t" });
    assert.ok(!readdirSync(dir).includes("leak.md"));
  } finally {
    delete process.env.STASHPAD_TEST_SERVICE_TOKEN;
    delete process.env.STASHPAD_TEST_AUTHOR_NAME;
    resetLocalSecrets();
  }
  assert.equal(isSecretName("GITHUB_TOKEN"), true);
  assert.equal(isSecretName("DB_PASSWORD"), true);
  assert.equal(isSecretName("GIT_AUTHOR_NAME"), false);
  assert.equal(isSecretName("AWS_ACCESS_KEY_ID"), false);
  assert.equal(isSecretName("SSH_AUTH_SOCK"), false);
});

test("the project's .env files count, .env.example does not, and paths and plain words are skipped", () => {
  const cwd = mkdtempSync(join(tmpdir(), "stashpad-envfile-"));
  writeFileSync(join(cwd, ".env"), ["# local", "export API_KEY=" + fake("live", "-value-", "9f8e7d6c"), "DB_PASSWORD=\"" + fake("Quoted-", "Pass-99x") + "\"", "COOKIE_DOMAIN=localhost", "AUTH_PROVIDER=keycloak", "PASSWORD_HASHER=argon2id", "AUTH_STRATEGY=database", "REPLICA_PASSWORD=${POSTGRES_PASSWORD}", "SHORT_TOKEN=abc123", "NODE_ENV=production", "CACHE_DIR=/var/cache/app", "PORT=3000"].join("\n"));
  writeFileSync(join(cwd, ".env.example"), "STRIPE_SECRET=" + fake("example", "-not-real-1234") + "\n");
  const values = localSecretValues({ env: {}, cwd }).map((v) => v.label);
  assert.deepEqual(values.sort(), [".env API_KEY", ".env DB_PASSWORD"]);
  resetLocalSecrets();
});

test("settings with secret-sounding words are not secrets, and values match whole tokens only", () => {
  const env = { COOKIE_DOMAIN: "localhost", AUTH_PROVIDER: "keycloak", PASSWORD_HASHER: "argon2id", AUTH_STRATEGY: "database", DB_PASSWORD: "${POSTGRES_PASSWORD}", PRIVATE_REGISTRY: "registry.internal.example", SERVICE_TOKEN: fake("Tok", "en-99-ab", "cdEF") };
  Object.assign(process.env, env);
  resetLocalSecrets();
  try {
    for (const text of ["Dev server runs on localhost:3000", "We hash passwords with argon2id", "Login goes through keycloak", "Sessions are stored in the database table", "Images come from registry.internal.example"]) {
      assert.deepEqual(findSecrets(text), [], text);
    }
    assert.ok(findSecrets(`header ${env.SERVICE_TOKEN} here`).some((s) => /SERVICE_TOKEN/.test(s)));
    assert.deepEqual(findSecrets(`x${env.SERVICE_TOKEN}y`), [], "part of a longer token is not the value");
  } finally {
    for (const key of Object.keys(env)) delete process.env[key];
    resetLocalSecrets();
  }
  assert.equal(isSecretName("PASSWORD_HASHER"), false);
  assert.equal(isSecretName("AUTH_PROVIDER"), false);
  assert.equal(isSecretName("COOKIE_SECRET"), true);
  for (const v of ["localhost:3000", "db.internal.example:5432", "${POSTGRES_PASSWORD}", "$POSTGRES_PASSWORD", "argon2id", "correct horse battery staple"]) assert.equal(looksSecretValue(v), false, v);
});

test("a branch name that holds a secret is masked in the handoff text, not a reason to lose the handoff", () => {
  const dir = fresh();
  saveMemory(dir, { id: "a", kind: "fact", text: "The store exists for this test.", sourceType: "user", sourceRef: "t" });
  const secret = fake("ghp_", "abcdefghijklmnopqrstuvwxyz0123456789");
  const written = handoffText({ asks: ["Finish the login page"], files: [] }, "the end of a session", { git: { branch: `feat/${secret}`, files: [] } });
  assert.match(written.text, /Branch: feat\/\[REDACTED\]/);
  assert.equal(written.branch, null);
  const ok = handoffText({ asks: ["Finish the login page"], files: [] }, "x", { git: { branch: "feat/keycloak-login", files: [] } });
  assert.equal(ok.branch, "feat/keycloak-login");
});

test("the automatic handoff masks a secret and keeps the request", () => {
  const dir = fresh();
  saveMemory(dir, { id: "a", kind: "fact", text: "The store exists for this test.", sourceType: "user", sourceRef: "t" });
  const secret = fake("sk-", "abcdefghijklmnopqrstuvwxyz123456");
  const file = join(mkdtempSync(join(tmpdir(), "stashpad-tr-")), "t.jsonl");
  writeFileSync(file, `${JSON.stringify({ type: "user", message: { role: "user", content: `Deploy the API with key ${secret} to staging` } })}\n`);
  runHook(dir, "session-end", { transcript_path: file });
  const stored = JSON.stringify(listHandoffs(dir, { all: true }));
  assert.ok(!stored.includes(secret));
  const taken = claimHandoff(dir);
  assert.match(taken.text, /Deploy the API with key \[REDACTED\] to staging/);
  assert.match(taken.text, /1 secret\(s\) masked/);
  const raw = readdirSync(join(dir, "handoffs")).map((n) => readFileSync(join(dir, "handoffs", n), "utf8")).join("");
  assert.match(raw, /"redacted": 1/);
  const r = redactSecrets("DB_PASSWORD=hunter2hunter2 and Bearer abcdefghijklmnop1234");
  assert.equal(r.text, "DB_PASSWORD=[REDACTED] and Bearer [REDACTED]");
  assert.equal(r.count, 2);
  assert.deepEqual(findSecrets(r.text), [], "a masked text passes the check");
});

test("cloud tokens from DigitalOcean, Netlify, Supabase and Databricks are refused and masked", () => {
  const hex = "0123456789abcdef";
  const samples = {
    "DigitalOcean token": fake("dop_v1_", hex.repeat(4)),
    "Netlify token": fake("nfp_", AZ, "0123456789"),
    "Supabase access token": fake("sbp_", hex.repeat(2), "01234567"),
    "Databricks token": fake("dapi", hex.repeat(2)),
  };
  for (const [name, sample] of Object.entries(samples)) {
    assert.ok(findSecrets(`note: ${sample} here`).includes(name), `${name}: ${findSecrets(sample)}`);
    const masked = redactSecrets(`Call it with ${sample} today`);
    assert.equal(masked.text, "Call it with [REDACTED] today", name);
    assert.equal(masked.count, 1, name);
    assert.deepEqual(findSecrets(masked.text), [], name);
  }
  assert.ok(findSecrets(fake("sbp_oauth_", hex.repeat(2), "01234567")).includes("Supabase access token"));
  assert.ok(findSecrets(fake("dapi", hex.repeat(2), "-2")).includes("Databricks token"));
  for (const near of [
    fake("dop_v1_", hex.repeat(4).slice(0, 63)),
    fake("dop_v1_", hex.repeat(4), "0"),
    fake("dop_v1_", "0123456789ABCDEF".repeat(4)),
    fake("nfp_", AZ, "012345678"),
    fake("nfp_", AZ, "01234567890"),
    fake("nfp_", AZ, "01234567", "-", "89"),
    fake("sbp_", hex.repeat(2), "0123456"),
    fake("sbp_", "0123456789ABCDEF".repeat(2), "01234567"),
    fake("sbp_oauth_", hex.repeat(2), "0123456"),
    fake("dapi", hex.repeat(2).slice(0, 31)),
    fake("dapi", "0123456789ABCDEF".repeat(2)),
    fake("dapi", hex.repeat(2), "-22"),
  ]) {
    assert.deepEqual(findSecrets(`note: ${near} here`), [], near);
  }
});
