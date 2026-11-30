import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRunAuditedBackgroundJob, mockConn } = vi.hoisted(() => ({
  mockRunAuditedBackgroundJob: vi.fn(async (_db, _jobName, runner) => runner()),
  mockConn: { run: vi.fn() },
}));

vi.mock('kysely', () => {
  const sql = Object.assign(
    (strings, ...values) => ({
      execute: (conn) => conn.run(strings.join('?'), values),
    }),
    { raw: (value) => value },
  );
  return { sql };
});

vi.mock('../../src/libs/audit.js', () => ({
  runAuditedBackgroundJob: mockRunAuditedBackgroundJob,
}));

vi.mock('../../src/libs/db2/index.js', () => ({
  default: class DataManagerMock {
    constructor() {
      return {
        db: {
          connection: () => ({ execute: (callback) => callback(mockConn) }),
        },
      };
    }
  },
}));

const redundantCounts = [
  { path: 'background_job.import', action: 'usage.updated', count: 3 },
  { path: 'background_job.process_no_use', action: 'agreement.updated', count: 1 },
];

const mockQueries = (batches = []) => {
  const queue = [...batches];
  mockConn.run.mockImplementation(async (text) => {
    if (text.includes('GROUP BY path, action')) return { rows: redundantCounts };
    if (text.includes('DELETE FROM audit_log')) return { rows: [queue.shift() || { selected: 0, removed: 0 }] };
    return { rows: [] };
  });
};

const deleteCalls = () => mockConn.run.mock.calls.filter(([text]) => text.includes('DELETE FROM audit_log'));

describe('audit_noop_cleanup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('parses options with a dry-run default', async () => {
    const { parseOptions, DEFAULT_CUTOFF } = await import('../../scripts/audit_noop_cleanup.ts');

    expect(parseOptions([])).toEqual({ execute: false, cutoff: DEFAULT_CUTOFF, batchSize: 20000, pauseMs: 500 });
    expect(parseOptions(['--execute', '--cutoff=2026-11-30 16:00:00', '--batch-size=500', '--pause-ms=0'])).toEqual({
      execute: true,
      cutoff: '2026-11-30 16:00:00',
      batchSize: 500,
      pauseMs: 0,
    });
    expect(() => parseOptions(['--batch-size=abc'])).toThrow('--batch-size');
    expect(() => parseOptions(['--cutoff=not-a-date'])).toThrow('--cutoff');
  });

  it('only reports counts on a dry run', async () => {
    mockQueries();
    const { main } = await import('../../scripts/audit_noop_cleanup.ts');

    const result = await main([]);

    expect(result).toBe(0);
    expect(deleteCalls()).toHaveLength(0);
    expect(mockRunAuditedBackgroundJob).not.toHaveBeenCalled();
  });

  it('limits candidates to pre-cutoff system background job rows in the old audit format', async () => {
    mockQueries();
    const { main } = await import('../../scripts/audit_noop_cleanup.ts');

    await main(['--cutoff=2026-11-30 15:00:00']);

    const [createText, createValues] = mockConn.run.mock.calls.find(([text]) => text.includes('CREATE TEMP TABLE'));
    expect(createText).toContain("path IN ('background_job.import', 'background_job.process_no_use')");
    expect(createText).toContain("metadata ? 'fields'");
    expect(createValues).toContain(1115);
    expect(createValues).toContain('2026-11-30 15:00:00');
  });

  it('deletes in batches until no redundant rows remain and audits the run', async () => {
    mockQueries([
      { selected: 2, removed: 2 },
      { selected: 2, removed: 1 },
    ]);
    const { main } = await import('../../scripts/audit_noop_cleanup.ts');

    const result = await main(['--execute', '--batch-size=2', '--pause-ms=0']);

    expect(result).toBe(3);
    expect(deleteCalls()).toHaveLength(3);
    expect(mockRunAuditedBackgroundJob).toHaveBeenCalledWith(
      expect.anything(),
      'audit_noop_cleanup',
      expect.any(Function),
      {
        metadata: { cutoff: '2026-11-30 15:00:00', redundant: redundantCounts },
      },
    );
  });
});
