/**
 * Where AI rulings and the daily AI count are kept.
 * Online: a Postgres database (DATABASE_URL). On your own computer: a file.
 * Both have: load(), get(key), put(key, ruling), take(day, limit)
 */
import fs from 'node:fs';
import path from 'node:path';

const DB_TIMEOUT_MS = 2500;

export function memoryStore() {
  return fileStore(null);
}

export function fileStore(filePath) {
  let data = { verdicts: {}, usage: { date: '', count: 0 } };
  if (filePath && fs.existsSync(filePath)) {
    try {
      data = { ...data, ...JSON.parse(fs.readFileSync(filePath, 'utf8')) };
    } catch {
      // Keep the unreadable file so no rulings are lost
      fs.renameSync(filePath, `${filePath}.broken-${Date.now()}`);
    }
  }
  const save = () => {
    if (!filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(`${filePath}.tmp`, JSON.stringify(data, null, 1));
    fs.renameSync(`${filePath}.tmp`, filePath);
  };
  return {
    name: filePath ? 'file' : 'memory',
    all: () => data.verdicts,
    async load() {
      return data.verdicts;
    },
    async get(key) {
      return data.verdicts[key] || null;
    },
    async put(key, ruling) {
      data.verdicts[key] = ruling;
      save();
    },
    async take(day, limit) {
      if (data.usage.date !== day) data.usage = { date: day, count: 0 };
      if (data.usage.count >= limit) return false;
      data.usage.count += 1;
      save();
      return true;
    }
  };
}

/** `pool` is anything with query(text, values), such as a pg Pool. */
export function postgresStore(pool) {
  let ready = null;
  const setUp = () => {
    ready ||= (async () => {
      await pool.query('CREATE TABLE IF NOT EXISTS ai_rulings (key text PRIMARY KEY, ruling jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
      await pool.query('CREATE TABLE IF NOT EXISTS ai_usage (day date PRIMARY KEY, count integer NOT NULL)');
    })().catch((err) => {
      ready = null; // try again next time
      throw err;
    });
    return ready;
  };
  const run = async (text, values = []) => {
    await setUp();
    return pool.query(text, values);
  };
  return {
    name: 'database',
    all: () => ({}),
    async load() {
      const { rows } = await run('SELECT key, ruling FROM ai_rulings ORDER BY updated_at DESC LIMIT 20000');
      return Object.fromEntries(rows.map((r) => [r.key, r.ruling]));
    },
    async get(key) {
      const { rows } = await run('SELECT ruling FROM ai_rulings WHERE key = $1', [key]);
      return rows[0]?.ruling || null;
    },
    async put(key, ruling) {
      // An AI answer must never replace a ruling a person made
      await run(
        `INSERT INTO ai_rulings (key, ruling) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET ruling = EXCLUDED.ruling, updated_at = now()
         WHERE ai_rulings.ruling->>'model' IS DISTINCT FROM 'human' OR EXCLUDED.ruling->>'model' = 'human'`,
        [key, JSON.stringify(ruling)]
      );
    },
    async take(day, limit) {
      const { rows } = await run(
        `INSERT INTO ai_usage (day, count) VALUES ($1::date, 1)
         ON CONFLICT (day) DO UPDATE SET count = ai_usage.count + 1 WHERE ai_usage.count < $2
         RETURNING count`,
        [day, limit]
      );
      return rows.length > 0;
    }
  };
}

/** Uses the database when DATABASE_URL is set, otherwise the file. */
export async function storeFromEnv(env, filePath) {
  if (!env.DATABASE_URL) return fileStore(filePath);
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    connectionString: env.DATABASE_URL,
    max: 4,
    connectionTimeoutMillis: 8000, // Neon may need a moment to wake up
    query_timeout: DB_TIMEOUT_MS * 2,
    idleTimeoutMillis: 30000
  });
  // Neon closes idle connections; without this listener that would crash the server
  pool.on('error', (err) => console.warn(`Database connection dropped: ${err.message}`));
  return postgresStore(pool);
}

/** Rejects instead of keeping a player waiting on a slow database. */
export function withTimeout(promise, ms = DB_TIMEOUT_MS) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('database too slow')), ms);
    })
  ]).finally(() => clearTimeout(timer));
}
