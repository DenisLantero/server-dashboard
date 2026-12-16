import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { closeSync, constants, fstatSync, openSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ApiError, dataDir } from "./control";
import { startupSecrets } from "./startup-secrets.mjs";

const shortSeconds = 12 * 60 * 60;
export const rememberedSeconds = 90 * 24 * 60 * 60;
const tokenFormat = /^[0-9a-f]{64}$/;
const digest = (text: string) => createHash("sha256").update(text).digest();

async function passwordDigest() {
  const injected = startupSecrets();
  if (injected) return Buffer.from(injected.loginDigest, "hex");
  const password = (await readFile(join(dataDir(), "password"), "utf8")).trim();
  if (!password) throw new ApiError("Accesso non configurato.", 503);
  return digest(password);
}

// Only an opaque verifier goes on disk. A password change invalidates existing
// cookies without writing the password digest into the session database.
function verifier(token: string, key: Buffer) {
  return createHmac("sha256", key)
    .update("serverspace:session:")
    .update(token)
    .digest("hex");
}

export class LoginSessions {
  private readonly db: DatabaseSync;

  constructor(readonly directory: string) {
    const path = join(directory, "sessions.sqlite");
    const fd = openSync(
      path,
      constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      const file = fstatSync(fd);
      if (!file.isFile() || file.mode & 0o077)
        throw new ApiError("Limita i permessi di sessions.sqlite a 600.", 503);
    } finally {
      closeSync(fd);
    }
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 1500;
      CREATE TABLE IF NOT EXISTS sessions (
        verifier TEXT PRIMARY KEY, expires INTEGER NOT NULL
      );
    `);
  }

  close() {
    this.db.close();
  }

  create(key: Buffer, remember: boolean, previous?: string) {
    const token = randomBytes(32).toString("hex");
    const now = Date.now();
    const lifetime = remember ? rememberedSeconds : shortSeconds;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (previous && tokenFormat.test(previous)) this.revoke(previous, key);
      this.db.prepare("DELETE FROM sessions WHERE expires <= ?").run(now);
      this.db
        .prepare("INSERT INTO sessions (verifier, expires) VALUES (?, ?)")
        .run(verifier(token, key), now + lifetime * 1000);
      this.db.exec(`
        DELETE FROM sessions WHERE rowid IN
          (SELECT rowid FROM sessions ORDER BY rowid DESC LIMIT -1 OFFSET 100);
        COMMIT;
      `);
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return token;
  }

  valid(token: string, key: Buffer) {
    return !!this.db
      .prepare("SELECT 1 FROM sessions WHERE verifier = ? AND expires > ?")
      .get(verifier(token, key), Date.now());
  }

  revoke(token: string, key: Buffer) {
    this.db
      .prepare("DELETE FROM sessions WHERE verifier = ?")
      .run(verifier(token, key));
  }
}

let store: LoginSessions | undefined;
function currentStore() {
  const directory = dataDir();
  if (store?.directory !== directory) {
    const next = new LoginSessions(directory);
    store?.close();
    store = next;
  }
  return store;
}

let failures: number[] = [];
export async function signIn(
  password: unknown,
  remember: boolean,
  previous?: string,
) {
  failures = failures.filter((t) => t > Date.now() - 60000);
  if (failures.length >= 15)
    throw new ApiError("Troppi tentativi. Riprova tra un minuto.", 429);
  const key = await passwordDigest();
  if (
    typeof password !== "string" ||
    !password ||
    !timingSafeEqual(key, digest(password))
  ) {
    failures.push(Date.now());
    throw new ApiError("Password errata.", 401);
  }
  return currentStore().create(key, remember, previous);
}

export async function requireSession(token: string | undefined) {
  if (token && tokenFormat.test(token)) {
    const key = await passwordDigest();
    const sessions = currentStore();
    if (sessions.valid(token, key)) return () => sessions.revoke(token, key);
  }
  throw new ApiError("Accedi alla dashboard.", 401);
}
