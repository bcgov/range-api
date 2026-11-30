import { sql } from 'kysely';
import { fileURLToPath } from 'url';
import DataManager from '../src/libs/db2/index.js';
import { runAuditedBackgroundJob } from '../src/libs/audit.js';
import { SYSTEM_USER_ID } from '../src/constants.js';

// Before #575 the import and process_no_use jobs wrote an audit row for every record on every
// hourly run, even when nothing changed. This one-off cleanup removes those redundant rows and
// keeps every row that recorded a new state. Rows written after the #575 deploy are untouched.
//
// Usage:
//   node build/scripts/audit_noop_cleanup.js                # dry run: report counts only
//   node build/scripts/audit_noop_cleanup.js --execute      # delete in batches
//   options: --cutoff="2026-11-30 15:00:00" --batch-size=20000 --pause-ms=500

export const DEFAULT_CUTOFF = '2026-11-30 15:00:00';
const TEMP_TABLE = 'audit_noop_cleanup_ids';

export type CleanupOptions = {
  execute: boolean;
  cutoff: string;
  batchSize: number;
  pauseMs: number;
};

export const parseOptions = (argv: string[]): CleanupOptions => {
  const value = (name: string) => argv.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];
  const positiveInt = (name: string, fallback: number) => {
    const parsed = Number(value(name) ?? fallback);
    if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`--${name} must be a non-negative integer`);
    return parsed;
  };

  const cutoff = value('cutoff') ?? DEFAULT_CUTOFF;
  if (Number.isNaN(new Date(cutoff.replace(' ', 'T')).getTime())) throw new Error('--cutoff must be a timestamp');

  return {
    execute: argv.includes('--execute'),
    cutoff,
    batchSize: Math.max(positiveInt('batch-size', 20000), 1),
    pauseMs: positiveInt('pause-ms', 500),
  };
};

// Usage, agreement and no-use rows are redundant when they repeat the previous row for the same
// record. Client rows also flipped between values within a single run (one row per FTA licensee
// row), so for clients only the first time each distinct state was recorded is kept.
export const findRedundantAuditRows = async (conn: any, cutoff: string) => {
  await sql`DROP TABLE IF EXISTS ${sql.raw(TEMP_TABLE)}`.execute(conn);
  await sql`
    CREATE TEMP TABLE ${sql.raw(TEMP_TABLE)} AS
    WITH candidates AS (
      SELECT id, path, action, entity_type, entity_id, agreement_id, created_at, metadata - 'fields' AS state
      FROM audit_log
      WHERE path IN ('background_job.import', 'background_job.process_no_use')
        AND action IN ('agreement.updated', 'usage.updated', 'client.updated')
        AND user_id = ${SYSTEM_USER_ID}
        AND metadata ? 'fields'
        AND created_at < ${cutoff}::timestamp
    ),
    ranked AS (
      SELECT
        id,
        path,
        action,
        CASE
          WHEN action = 'client.updated' THEN
            row_number() OVER (
              PARTITION BY path, action, entity_type, entity_id, agreement_id, state
              ORDER BY created_at, id
            ) > 1
          ELSE
            COALESCE(
              lag(state) OVER (
                PARTITION BY path, action, entity_type, entity_id, agreement_id
                ORDER BY created_at, id
              ) = state,
              false
            )
        END AS redundant
      FROM candidates
    )
    SELECT id, path, action FROM ranked WHERE redundant
  `.execute(conn);
  await sql`CREATE INDEX ON ${sql.raw(TEMP_TABLE)} (id)`.execute(conn);

  const result: any = await sql`
    SELECT path, action, count(*)::int AS count
    FROM ${sql.raw(TEMP_TABLE)}
    GROUP BY path, action
    ORDER BY path, action
  `.execute(conn);
  return result.rows as { path: string; action: string; count: number }[];
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Each batch is its own statement (autocommit) so WAL, replication and archiving keep up.
export const deleteRedundantAuditRows = async (conn: any, batchSize: number, pauseMs: number) => {
  let deleted = 0;
  for (;;) {
    const result: any = await sql`
      WITH batch AS (
        DELETE FROM ${sql.raw(TEMP_TABLE)}
        WHERE id IN (SELECT id FROM ${sql.raw(TEMP_TABLE)} ORDER BY id LIMIT ${batchSize})
        RETURNING id
      ),
      removed AS (
        DELETE FROM audit_log WHERE id IN (SELECT id FROM batch) RETURNING id
      )
      SELECT (SELECT count(*) FROM batch)::int AS selected, (SELECT count(*) FROM removed)::int AS removed
    `.execute(conn);

    const { selected, removed } = result.rows[0];
    if (selected === 0) return deleted;

    deleted += removed;
    console.log(`Deleted ${deleted} redundant audit rows so far`);
    if (pauseMs > 0) await sleep(pauseMs);
  }
};

export const main = async (argv: string[] = process.argv.slice(2)) => {
  const options = parseOptions(argv);
  const dm: any = new DataManager();
  const { db } = dm;

  return db.connection().execute(async (conn: any) => {
    console.log(`Finding redundant background job audit rows before ${options.cutoff}...`);
    const redundant = await findRedundantAuditRows(conn, options.cutoff);
    const total = redundant.reduce((sum, row) => sum + row.count, 0);
    redundant.forEach((row) => console.log(`${row.path} ${row.action}: ${row.count}`));
    console.log(`Total redundant rows: ${total}`);

    if (!options.execute) {
      console.log('Dry run only. Re-run with --execute to delete.');
      return 0;
    }

    const deleted = await runAuditedBackgroundJob(
      db,
      'audit_noop_cleanup',
      () => deleteRedundantAuditRows(conn, options.batchSize, options.pauseMs),
      { metadata: { cutoff: options.cutoff, redundant } },
    );
    console.log(`Deleted ${deleted} redundant audit rows. Run VACUUM on audit_log to reclaim space.`);
    return deleted;
  });
};

const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] === __filename) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(`Audit no-op cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
}
