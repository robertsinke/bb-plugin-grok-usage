import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { spawn } from 'node:child_process';
import { defineRpcContract, type BbPluginApi } from '@get-bb/plugin-sdk';
import { z } from 'zod';

const identity = { plan: null, accountEmail: null, planLabel: null } as const;
const windowSchema = z.object({
  id: z.string(),
  kind: z.enum(['five-hour', 'daily', 'weekly', 'custom']),
  label: z.string(),
  usedPercent: z.number().nonnegative(),
  resetsAt: z.string().nullable(),
  model: z.null(),
  cost: z.object({ usedUsdCents: z.number().nonnegative(), limitUsdCents: z.number().positive() }).nullable(),
});
const base = { plan: z.null(), accountEmail: z.string().nullable(), planLabel: z.string().nullable() };
const usageSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), ...base, windows: z.array(windowSchema) }),
  z.object({ status: z.literal('not_installed'), ...base }),
  z.object({ status: z.literal('unauthenticated'), ...base }),
  z.object({ status: z.literal('expired'), ...base }),
  z.object({ status: z.literal('error'), ...base, message: z.string() }),
]);
const resourceSchema = z.object({
  accountKey: z.null(),
  id: z.string(),
  providerId: z.string(),
  label: z.string(),
  scope: z.object({ kind: z.literal('host'), hostId: z.string(), hostName: z.string() }),
});
export const contract = defineRpcContract({
  'provider-usage.v1.listResources': {
    input: z.object({}).strict(),
    output: z.object({ resources: z.array(resourceSchema) }),
    experimental_description: 'List the Grok Build usage account.',
  },
  'provider-usage.v1.getResource': {
    input: z.object({ resourceId: z.string(), refresh: z.boolean() }).strict(),
    output: z.object({ accountKey: z.null(), observedAt: z.number().int().nullable(), usage: usageSchema }),
    experimental_description: 'Read the Grok Build plan limit.',
  },
});

type Usage = z.infer<typeof usageSchema>;
export type UsageRun = {
  stdout: string;
  stderr: string;
  code: number | null;
  errorCode?: string;
  tooBig?: boolean;
  timedOut?: boolean;
};

const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const emailPattern = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const planLabel = /^[A-Za-z0-9][A-Za-z0-9 +.-]{0,39}$/;
const unavailable = (message: string): Usage => ({ status: 'error', ...identity, message });

const reportSchema = z.object({
  status: z.string(),
  plan: z.string().optional(),
  period: z.enum(['weekly', 'monthly']).optional(),
  usedPercent: z.number().optional(),
  resetsAt: z.string().nullable().optional(),
  payAsYouGo: z.object({
    mode: z.string(),
    usedCents: z.number().optional(),
    limitCents: z.number().optional(),
  }).optional(),
  partialFailure: z.unknown().nullable().optional(),
});

function fromText(text: string): Usage | null {
  if (text.includes('not signed in')) return { status: 'unauthenticated', ...identity };
  if (text.includes("can't show your plan's usage here yet")) return unavailable('Grok cannot show the plan limit on the shell route. Use the daemon route.');
  if (text.includes("can't report usage yet")) return unavailable("Grok's background service cannot report usage yet.");
  if (text.includes('Usage limits are managed by your team.')) return unavailable('Usage limits are managed by your team.');
  if (text.includes('No billing data available.')) return unavailable('No billing data available.');
  return null;
}

function costOf(pay: z.infer<typeof reportSchema>['payAsYouGo']) {
  if (pay?.mode !== 'limited' || pay.usedCents === undefined || pay.limitCents === undefined) return null;
  const usedUsdCents = pay.usedCents;
  const limitUsdCents = pay.limitCents;
  if (!Number.isInteger(usedUsdCents) || !Number.isInteger(limitUsdCents) || usedUsdCents < 0 || limitUsdCents <= 0) return null;
  return { usedUsdCents, limitUsdCents };
}

export function parseAccountEmail(run: UsageRun): string | null {
  const stdout = run.stdout.trim();
  if (!stdout.startsWith('{')) return null;
  let json: unknown;
  try { json = JSON.parse(stdout); } catch { return null; }
  const parsed = z.object({
    isAuthenticated: z.boolean().optional(),
    userInfo: z.object({ email: z.string().optional() }).nullish(),
  }).safeParse(json);
  if (!parsed.success || parsed.data.isAuthenticated === false) return null;
  const email = parsed.data.userInfo?.email?.trim() ?? '';
  return emailPattern.test(email) && email.length <= 254 ? email : null;
}

export function parseReport(run: UsageRun): Usage {
  if (run.errorCode === 'ENOENT') return { status: 'not_installed', ...identity };
  if (run.timedOut) return unavailable('Could not reach Grok usage.');
  if (run.tooBig) return unavailable('Grok usage report exceeded the size limit.');
  const stdout = run.stdout.trim();
  if (stdout.startsWith('{')) {
    let json: unknown;
    try { json = JSON.parse(stdout); } catch { return unavailable('Grok usage was not found; the report may have changed.'); }
    const parsed = reportSchema.safeParse(json);
    if (!parsed.success) return unavailable('Grok usage was not found; the report may have changed.');
    const report = parsed.data;
    if (report.status === 'managedByTeam' || report.status === 'selfMetered') return unavailable('Usage limits are managed by your team.');
    if (report.status === 'noBillingData') return unavailable('No billing data available.');
    if (report.status === 'apiKey') return unavailable('Grok usage is not available for an API key login.');
    if (report.status === 'modelEndpoint') return unavailable('Grok usage is not available for this login.');
    if (report.status !== 'ok') return unavailable('Grok usage was not found; the report may have changed.');
    if (report.partialFailure != null) return unavailable('Grok usage was incomplete.');
    if (report.period === undefined || report.usedPercent === undefined || !Number.isFinite(report.usedPercent) || report.usedPercent < 0) {
      return unavailable('Grok usage was not found; the report may have changed.');
    }
    const rawReset = report.resetsAt ?? null;
    const resetsAt = rawReset && timestamp.test(rawReset) && Number.isFinite(Date.parse(rawReset)) ? new Date(rawReset).toISOString() : null;
    const label = report.plan && planLabel.test(report.plan) ? report.plan : null;
    return {
      status: 'ok',
      ...identity,
      planLabel: label,
      windows: [{
        id: report.period,
        kind: report.period === 'weekly' ? 'weekly' : 'custom',
        label: report.period === 'weekly' ? 'Weekly' : 'Monthly',
        usedPercent: report.usedPercent,
        resetsAt,
        model: null,
        cost: costOf(report.payAsYouGo),
      }],
    };
  }
  return fromText(`${stdout}\n${run.stderr}`) ?? unavailable('Grok usage was not found; the report may have changed.');
}

async function resolveGrok(): Promise<string | null> {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(dir => dir.startsWith('/'));
  if (process.env.HOME?.startsWith('/')) dirs.push(join(process.env.HOME, '.local', 'bin'));
  const seen = new Set<string>();
  for (const dir of dirs) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const bin = join(dir, 'grok');
    try {
      await access(bin, constants.X_OK);
      return bin;
    } catch { /* try the next directory */ }
  }
  return null;
}

export async function runGrok(args: string[]): Promise<UsageRun> {
  const bin = await resolveGrok();
  if (!bin) return { stdout: '', stderr: '', code: null, errorCode: 'ENOENT' };
  return await new Promise(resolve => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let size = 0;
    let tooBig = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 15_000);
    const take = (chunk: Buffer, target: 'stdout' | 'stderr') => {
      size += chunk.byteLength;
      if (size > 65_536) { tooBig = true; child.kill(); return; }
      if (target === 'stdout') stdout += chunk.toString('utf8');
      else stderr += chunk.toString('utf8');
    };
    child.stdout.on('data', chunk => take(chunk, 'stdout'));
    child.stderr.on('data', chunk => take(chunk, 'stderr'));
    child.on('error', error => {
      clearTimeout(timer);
      const errorCode = error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined;
      resolve({ stdout, stderr, code: null, errorCode, tooBig, timedOut });
    });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code, tooBig, timedOut });
    });
  });
}

export function start(
  bb: BbPluginApi,
  run: () => Promise<UsageRun> = () => runGrok(['usage', '--json']),
  account: () => Promise<UsageRun> = () => runGrok(['whoami', '--format', 'json']),
) {
  let cached: { usage: Usage; observedAt: number } | null = null;
  bb.rpc.register(contract, {
    'provider-usage.v1.listResources': async () => {
      const [config, hosts] = await Promise.all([bb.sdk.system.config(), bb.sdk.hosts.list()]);
      const host = hosts.find(item => item.id === config.primaryHostId);
      return { resources: host ? [{ id: 'account', providerId: 'acp-grok', label: 'Grok Build', accountKey: null, scope: { kind: 'host' as const, hostId: host.id, hostName: host.name } }] : [] };
    },
    'provider-usage.v1.getResource': async ({ resourceId, refresh }) => {
      if (resourceId !== 'account') throw new Error('Unknown usage resource');
      if (!refresh && cached && Date.now() - cached.observedAt < 300_000) return { accountKey: null, ...cached };
      const [usageRun, accountRun] = await Promise.all([run(), account()]);
      const usage = parseReport(usageRun);
      if (usage.status === 'ok') usage.accountEmail = parseAccountEmail(accountRun);
      if (usage.status === 'ok') { cached = { usage, observedAt: Date.now() }; return { accountKey: null, ...cached }; }
      cached = null;
      return { accountKey: null, observedAt: null, usage };
    },
  }, { experimental_discoverable: true, experimental_description: 'Grok Build usage source' });
}

export default function plugin(bb: BbPluginApi) {
  start(bb);
}
