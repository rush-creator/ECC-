// 04 · Polling and retries run as code; no model round-trip per wait.
import { startExport } from '#servers/demo-crm/start_export.ts';
import { getExportStatus } from '#servers/demo-crm/get_export_status.ts';
import { flakyPing } from '#servers/demo-crm/flaky_ping.ts';
import { poll, retry } from '#runtime/loops.ts';

export default async function main() {
  const ping = await retry(() => flakyPing(), { attempts: 5, baseDelayMs: 50 });
  const { jobId } = await startExport();
  const status = await poll(() => getExportStatus({ jobId }), { until: (s) => s.state === 'done', intervalMs: 100, timeoutMs: 5000 });
  return { ping, status };
}
