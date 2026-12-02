import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAccountEmail, parseReport, start, type UsageRun } from './server.ts';

const live: UsageRun = {
  stdout: '{"status":"ok","plan":"Pro+","period":"monthly","usedPercent":28.328244274809162,"resetsAt":"2026-12-14T17:18:49Z","payAsYouGo":{"mode":"disabled"},"partialFailure":null}',
  stderr: '',
  code: 0,
};

test('maps a plan report to one monthly window', () => {
  const usage = parseReport(live);
  assert.equal(usage.status, 'ok');
  if (usage.status !== 'ok') return;
  assert.equal(usage.planLabel, 'Pro+');
  assert.equal(usage.plan, null);
  assert.deepEqual(usage.windows, [{
    id: 'monthly',
    kind: 'custom',
    label: 'Monthly',
    usedPercent: 28.328244274809162,
    resetsAt: '2026-12-14T17:18:49.000Z',
    model: null,
    cost: null,
  }]);
  const weekly = parseReport({ ...live, stdout: live.stdout.replace('monthly', 'weekly') });
  assert.equal(weekly.status, 'ok');
  if (weekly.status === 'ok') assert.equal(weekly.windows[0].kind, 'weekly');
  const limited = parseReport({ ...live, stdout: live.stdout.replace('"mode":"disabled"', '"mode":"limited","usedCents":250,"limitCents":1000') });
  assert.equal(limited.status, 'ok');
  if (limited.status === 'ok') assert.equal(limited.windows[0].cost?.usedUsdCents, 250);
  const oddPlan = parseReport({ ...live, stdout: live.stdout.replace('Pro+', '???') });
  assert.equal(oddPlan.status, 'ok');
  if (oddPlan.status === 'ok') assert.equal(oddPlan.planLabel, null);
  const badReset = parseReport({ ...live, stdout: live.stdout.replace('2026-12-14T17:18:49Z', 'soon') });
  assert.equal(badReset.status, 'ok');
  if (badReset.status === 'ok') assert.equal(badReset.windows[0].resetsAt, null);
});

test('refuses incomplete, unknown, and unsigned reports', () => {
  assert.equal(parseReport({ ...live, stdout: live.stdout.replace('"partialFailure":null', '"partialFailure":"meter"') }).status, 'error');
  const managed = parseReport({ stdout: '{"status":"managedByTeam"}', stderr: '', code: 0 });
  assert.equal(managed.status, 'error');
  if (managed.status === 'error') assert.equal(managed.message, 'Usage limits are managed by your team.');
  assert.equal(parseReport({ stdout: '', stderr: 'you are not signed in\n', code: 1 }).status, 'unauthenticated');
  const teamText = parseReport({ stdout: 'Usage limits are managed by your team.\n', stderr: '', code: 0 });
  assert.equal(teamText.status, 'error');
  if (teamText.status === 'error') assert.equal(teamText.message, 'Usage limits are managed by your team.');
  assert.equal(parseReport({ stdout: '', stderr: '', code: null, errorCode: 'ENOENT' }).status, 'not_installed');
  const timedOut = parseReport({ stdout: '', stderr: '', code: null, timedOut: true });
  assert.equal(timedOut.status, 'error');
  if (timedOut.status === 'error') assert.equal(timedOut.message, 'Could not reach Grok usage.');
  assert.equal(parseReport({ stdout: '{', stderr: '', code: 1 }).status, 'error');
});

test('uses the whoami email as the account name', () => {
  const account = (stdout: string): UsageRun => ({ stdout, stderr: '', code: 0 });
  assert.equal(parseAccountEmail(account('{"isAuthenticated":true,"userInfo":{"email":"a@b.co"}}')), 'a@b.co');
  assert.equal(parseAccountEmail(account('{"isAuthenticated":false,"userInfo":{"email":"a@b.co"}}')), null);
  assert.equal(parseAccountEmail(account('{"userInfo":{"email":"not-an-email"}}')), null);
  assert.equal(parseAccountEmail(account('Not logged in')), null);
});

test('caches a good report and drops the cache after a failure', async () => {
  let run: UsageRun = live;
  let calls = 0;
  let handlers: Record<string, (input: { resourceId: string; refresh: boolean }) => Promise<{ usage: { status: string; accountEmail?: string | null } }>>;
  start({
    rpc: { register: (_contract: unknown, value: typeof handlers) => { handlers = value; } },
    sdk: { system: { config: async () => ({ primaryHostId: 'host-1' }) }, hosts: { list: async () => [{ id: 'host-1', name: 'This Mac' }] } },
  } as never, async () => { calls += 1; return run; }, async () => ({ stdout: '{"isAuthenticated":true,"userInfo":{"email":"a@b.co"}}', stderr: '', code: 0 }));
  const get = (refresh = false) => handlers['provider-usage.v1.getResource']({ resourceId: 'account', refresh });
  assert.equal((await get()).usage.accountEmail, 'a@b.co');
  assert.equal((await get()).usage.status, 'ok');
  assert.equal((await get()).usage.status, 'ok');
  assert.equal(calls, 1);
  run = { stdout: '', stderr: 'you are not signed in\n', code: 1 };
  assert.equal((await get(true)).usage.status, 'unauthenticated');
  assert.equal((await get()).usage.status, 'unauthenticated');
  assert.equal(calls, 3);
  await assert.rejects(() => handlers['provider-usage.v1.getResource']({ resourceId: 'unknown', refresh: false }));
});
