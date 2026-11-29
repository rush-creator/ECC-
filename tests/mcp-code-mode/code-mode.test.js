/**
 * Integration tests for mcp-code-mode/ (code mode for MCP).
 *
 * Uses only the offline demo-crm fixture server. Requires Node >= 22.18 (native
 * TypeScript type stripping + permission model); skipped on older runtimes.
 *
 * Run with: node tests/mcp-code-mode/code-mode.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', 'mcp-code-mode');

function supported() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 18);
}

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    return true;
  } catch (err) {
    console.log(`  ✗ ${name}`);
    console.log(`    Error: ${err.message}`);
    return false;
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-code-mode-test-'));
const configPath = path.join(tmp, 'mcp.config.json');
fs.writeFileSync(
  configPath,
  JSON.stringify({
    servers: { 'demo-crm': { command: process.execPath, args: ['${ROOT}/fixtures/demo-crm-server.ts'] } },
    privacy: {
      enabled: true,
      fields: {
        EMAIL: { pattern: 'email', keys: ['email'] },
        PHONE: { pattern: 'phone', keys: ['phone'] },
      },
    },
    sandbox: { timeoutMs: 15000, memoryMb: 128, maxRows: 5 },
  }),
);

const env = { ...process.env, MCP_CODE_MODE_CONFIG: configPath, MCP_CODE_MODE_STATE_DIR: path.join(tmp, 'state') };
const created = [];

function node(args, input) {
  return spawnSync(process.execPath, args, { cwd: ROOT, env, input, encoding: 'utf8', timeout: 60000 });
}

function run(code, extra = []) {
  const res = node(['bin/run.ts', '-', ...extra], code);
  const out = res.stdout.trim();
  try {
    return JSON.parse(out);
  } catch {
    throw new Error(`run.ts did not print JSON (status ${res.status}): ${out || res.stderr}`);
  }
}

function runTests() {
  console.log('\n=== Testing mcp-code-mode ===\n');
  let passed = 0;
  let failed = 0;
  const record = ok => (ok ? passed++ : failed++);

  if (!supported()) {
    console.log(`  - skipped: Node ${process.versions.node} lacks type stripping / permission model (need >= 22.18)`);
    console.log(`\nPassed: 0\nFailed: 0`);
    return;
  }

  const outDir = path.join(tmp, 'servers');

  record(test('generator writes one typed wrapper per tool with a single callMCPTool()', () => {
    const res = node(['bin/generate.ts', '--out', outDir]);
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);
    const file = fs.readFileSync(path.join(outDir, 'demo-crm', 'list_contacts.ts'), 'utf8');
    assert.match(file, /export type ListContactsInput = \{/);
    assert.match(file, /export type ListContactsOutput = \{/);
    assert.match(file, /stage\?: "lead" \| "qualified"/);
    assert.strictEqual((file.match(/callMCPTool</g) || []).length, 1);
    const catalog = JSON.parse(fs.readFileSync(path.join(outDir, '_catalog.json'), 'utf8'));
    assert.strictEqual(catalog.tools.length, 6);
    assert.ok(catalog.tools.every(t => t.signature && t.file.startsWith('servers/demo-crm/')));
  }));

  record(test('committed demo-crm wrappers match the generator output', () => {
    for (const f of fs.readdirSync(path.join(outDir, 'demo-crm'))) {
      assert.strictEqual(
        fs.readFileSync(path.join(ROOT, 'servers', 'demo-crm', f), 'utf8'),
        fs.readFileSync(path.join(outDir, 'demo-crm', f), 'utf8'),
        `servers/demo-crm/${f} is stale: run node bin/generate.ts`,
      );
    }
  }));

  record(test('search_tools supports name / description / full detail levels', () => {
    const byName = JSON.parse(node(['bin/search-tools.ts', 'send email', '--detail', 'name']).stdout);
    assert.deepStrictEqual(Object.keys(byName.results[0]).sort(), ['file', 'kind', 'server', 'tool']);
    const full = JSON.parse(node(['bin/search-tools.ts', 'list contacts', '--detail', 'full', '--limit', '1']).stdout);
    assert.strictEqual(full.results[0].tool, 'list_contacts');
    assert.ok(full.results[0].inputSchema.properties.stage);
    assert.ok(full.results[0].outputSchema);
  }));

  record(test('results are reduced to a count plus at most maxRows rows', () => {
    const report = run(`import { listContacts } from '#servers/demo-crm/list_contacts.ts';
export default async () => (await listContacts({ limit: 40 })).contacts;`);
    assert.strictEqual(report.ok, true, report.error);
    assert.strictEqual(report.result.count, 40);
    assert.strictEqual(report.result.rows.length, 5);
    assert.strictEqual(report.result.omitted, 35);
  }));

  record(test('private fields reach the sandbox only as tokens and round-trip to tools', () => {
    const report = run(`import { getContact } from '#servers/demo-crm/get_contact.ts';
import { sendEmail } from '#servers/demo-crm/send_email.ts';
export default async () => {
  const c = await getContact({ id: 'c003' });
  console.log(c.email);
  const r = await sendEmail({ to: c.email, subject: 's', body: 'b' });
  return { email: c.email, phone: c.phone, sentTo: r.to };
};`);
    assert.strictEqual(report.ok, true, report.error);
    assert.match(report.result.email, /^\[EMAIL_\d+\]$/);
    assert.match(report.result.phone, /^\[PHONE_\d+\]$/);
    // The server rejects anything that is not a real address, so success proves detokenization.
    assert.strictEqual(report.result.sentTo, report.result.email);
    assert.ok(!/@example\.com/.test(JSON.stringify(report)), 'raw email leaked');
    const vault = path.join(tmp, 'state', 'vault.json');
    assert.ok(fs.existsSync(vault));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(vault).mode & 0o777, 0o600);
  }));

  record(test('tokens stay stable across runs', () => {
    const a = run(`import { getContact } from '#servers/demo-crm/get_contact.ts';
export default async () => (await getContact({ id: 'c003' })).email;`);
    const b = run(`import { getContact } from '#servers/demo-crm/get_contact.ts';
export default async () => (await getContact({ id: 'c003' })).email;`);
    assert.strictEqual(a.result, b.result);
  }));

  record(test('polling and retries run inside the sandbox', () => {
    const report = run(`import { startExport } from '#servers/demo-crm/start_export.ts';
import { getExportStatus } from '#servers/demo-crm/get_export_status.ts';
import { flakyPing } from '#servers/demo-crm/flaky_ping.ts';
import { poll, retry } from '#runtime/loops.ts';
export default async () => {
  const ping = await retry(() => flakyPing(), { attempts: 4, baseDelayMs: 10 });
  const { jobId } = await startExport();
  const s = await poll(() => getExportStatus({ jobId }), { until: (x) => x.state === 'done', intervalMs: 10 });
  return { ping, state: s.state };
};`);
    assert.strictEqual(report.ok, true, report.error);
    assert.strictEqual(report.result.state, 'done');
    assert.strictEqual(report.result.ping.attempts, 3);
    assert.strictEqual(report.stats.toolCalls, 7);
  }));

  record(test('sandbox denies network, child processes, env secrets and reads outside its paths', () => {
    process.env.MCP_CODE_MODE_TEST_SECRET = 'should-not-leak';
    const probes = {
      net: `import net from 'node:net'; export default () => 1;`,
      fetch: `export default async () => (await fetch('https://example.com')).status;`,
      child: `export default async () => (await import('node:child_process')).execSync('id').toString();`,
      read: `import { readFileSync } from 'node:fs'; export default () => readFileSync('../mcp.config.json', 'utf8');`,
      write: `import { writeFileSync } from 'node:fs'; export default () => writeFileSync('../runtime/pwned.ts', '');`,
    };
    for (const [name, code] of Object.entries(probes)) {
      const report = run(code);
      assert.strictEqual(report.ok, false, `${name} probe should fail`);
    }
    const envReport = run(`export default () => JSON.stringify(process.env);`);
    assert.ok(!envReport.result.includes('should-not-leak'));
    assert.ok(!fs.existsSync(path.join(ROOT, 'runtime', 'pwned.ts')));
  }));

  record(test('time and memory limits are enforced', () => {
    const slow = run(`export default () => { for (;;) {} };`, ['--timeout', '1000']);
    assert.strictEqual(slow.ok, false);
    assert.match(slow.error, /timeout/);
    const hungry = run(`export default () => { const a = []; for (;;) a.push(new Array(1e6).fill(1.5)); };`, ['--memory', '48']);
    assert.strictEqual(hungry.ok, false);
    assert.match(hungry.error, /memory|exited/);
  }));

  record(test('save-skill writes <name>.ts and SKILL.md with frontmatter', () => {
    const script = path.join(tmp, 'skill-src.ts');
    fs.writeFileSync(script, `import { listContacts } from '#servers/demo-crm/list_contacts.ts';\nexport async function countLeads() { return (await listContacts({ stage: 'lead' })).total; }\nexport default countLeads;\n`);
    const name = `test-skill-${process.pid}`;
    created.push(path.join(ROOT, 'skills', name));
    const res = node(['bin/save-skill.ts', script, '--name', name, '--description', 'Count CRM leads']);
    assert.strictEqual(res.status, 0, res.stderr);
    const md = fs.readFileSync(path.join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
    assert.match(md, /^---\nname: test-skill-/);
    assert.match(md, /## When to Use/);
    assert.match(md, /`demo-crm\/list_contacts`/);
    const report = run(`import countLeads from '#skills/${name}/${name}.ts';\nexport default countLeads;`);
    assert.strictEqual(report.ok, true, report.error);
    assert.strictEqual(typeof report.result, 'number');
  }));

  console.log(`\nPassed: ${passed}\nFailed: ${failed}`);
  if (failed > 0) process.exitCode = 1;
}

try {
  runTests();
} finally {
  for (const dir of created) fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
}
