/**
 * Tests for scripts/lib/ambition-signals.js and scripts/ambition-signals.js
 *
 * Run with: node tests/lib/ambition-signals.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const {
  GIT_LOG_FORMAT,
  parseGitLog,
  classifyCommit,
  weekStart,
  computeSignals,
  formatReport,
} = require('../../scripts/lib/ambition-signals');

const cliPath = path.join(__dirname, '..', '..', 'scripts', 'ambition-signals.js');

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

function record(hash, date, subject) {
  return `${hash}\x1f${date}\x1f${subject}\x1e`;
}

function commitsForWeek(mondayIso, total, reverts) {
  const list = [];
  for (let i = 0; i < total; i += 1) {
    list.push({
      hash: `${mondayIso}-${i}`,
      date: `${mondayIso}T12:00:00Z`,
      subject: i < reverts ? `Revert "feat: thing ${i}"` : `feat: thing ${i}`,
    });
  }
  return list;
}

function runTests() {
  console.log('\n=== Testing ambition-signals ===\n');
  let passed = 0;
  let failed = 0;

  if (test('parseGitLog reads hash, date and subject from the git format', () => {
    const text = record('abc', '2026-12-01T10:00:00+09:00', 'feat: add x')
      + '\n' + record('def', '2026-12-02T10:00:00Z', 'fix(hooks): y');
    const commits = parseGitLog(text);
    assert.deepStrictEqual(commits.map(c => c.hash), ['abc', 'def']);
    assert.strictEqual(commits[1].subject, 'fix(hooks): y');
  })) passed++; else failed++;

  if (test('parseGitLog ignores empty input and malformed records', () => {
    assert.deepStrictEqual(parseGitLog(''), []);
    assert.deepStrictEqual(parseGitLog(undefined), []);
    assert.deepStrictEqual(parseGitLog('junk\x1e'), []);
    assert.deepStrictEqual(parseGitLog(record('a', 'not-a-date', 'feat: x')), []);
  })) passed++; else failed++;

  if (test('GIT_LOG_FORMAT uses the separators parseGitLog expects', () => {
    assert.ok(GIT_LOG_FORMAT.includes('\x1f'));
    assert.ok(GIT_LOG_FORMAT.endsWith('\x1e'));
  })) passed++; else failed++;

  if (test('classifyCommit recognizes git and conventional reverts', () => {
    assert.strictEqual(classifyCommit('Revert "docs(skills): refresh source"'), 'revert');
    assert.strictEqual(classifyCommit('revert: drop flaky hook'), 'revert');
    assert.strictEqual(classifyCommit('revert(hooks)!: undo change'), 'revert');
  })) passed++; else failed++;

  if (test('classifyCommit recognizes fix commits and leaves the rest as other', () => {
    assert.strictEqual(classifyCommit('fix(install): guard adapter'), 'fix');
    assert.strictEqual(classifyCommit('fix: typo'), 'fix');
    assert.strictEqual(classifyCommit('feat: fix-like name'), 'other');
    assert.strictEqual(classifyCommit('prefix: not a fix'), 'other');
    assert.strictEqual(classifyCommit(undefined), 'other');
  })) passed++; else failed++;

  if (test('weekStart buckets dates into Monday-based UTC weeks', () => {
    assert.strictEqual(weekStart('2026-12-09T08:00:00Z'), '2026-12-07'); // Wednesday
    assert.strictEqual(weekStart('2026-12-07T00:00:00Z'), '2026-12-07'); // Monday
    assert.strictEqual(weekStart('2026-12-13T23:59:00Z'), '2026-12-07'); // Sunday
  })) passed++; else failed++;

  if (test('computeSignals reports overall rates and handles no commits', () => {
    const empty = computeSignals([]);
    assert.strictEqual(empty.overall.commits, 0);
    assert.strictEqual(empty.overall.revertRate, 0);
    assert.strictEqual(empty.trend, 'insufficient-data');

    const signals = computeSignals([
      { hash: 'a', date: '2026-12-01T00:00:00Z', subject: 'feat: a' },
      { hash: 'b', date: '2026-12-01T00:00:00Z', subject: 'fix: b' },
      { hash: 'c', date: '2026-12-02T00:00:00Z', subject: 'Revert "feat: a"' },
      { hash: 'd', date: '2026-12-02T00:00:00Z', subject: 'docs: d' },
    ]);
    assert.strictEqual(signals.overall.reverts, 1);
    assert.strictEqual(signals.overall.fixes, 1);
    assert.strictEqual(signals.overall.revertRate, 0.25);
    assert.strictEqual(signals.weeks.length, 1);
  })) passed++; else failed++;

  if (test('computeSignals flags a rising revert-rate trend', () => {
    const commits = [
      ...commitsForWeek('2026-11-02', 10, 0),
      ...commitsForWeek('2026-11-09', 10, 0),
      ...commitsForWeek('2026-11-16', 10, 2),
      ...commitsForWeek('2026-11-23', 10, 3),
    ];
    const signals = computeSignals(commits);
    assert.strictEqual(signals.weeks.length, 4);
    assert.strictEqual(signals.trend, 'rising');
    assert.match(formatReport(signals), /step back a level/);
  })) passed++; else failed++;

  if (test('computeSignals reports falling and flat trends', () => {
    const falling = computeSignals([
      ...commitsForWeek('2026-11-02', 10, 3),
      ...commitsForWeek('2026-11-09', 10, 2),
      ...commitsForWeek('2026-11-16', 10, 0),
      ...commitsForWeek('2026-11-23', 10, 0),
    ]);
    assert.strictEqual(falling.trend, 'falling');
    const flat = computeSignals([
      ...commitsForWeek('2026-11-02', 10, 1),
      ...commitsForWeek('2026-11-09', 10, 1),
      ...commitsForWeek('2026-11-16', 10, 1),
      ...commitsForWeek('2026-11-23', 10, 1),
    ]);
    assert.strictEqual(flat.trend, 'flat');
    assert.doesNotMatch(formatReport(flat), /step back a level/);
  })) passed++; else failed++;

  if (test('formatReport notes shallow clones and the window', () => {
    const report = formatReport(computeSignals([]), { since: '30 days ago', shallow: true });
    assert.match(report, /since 30 days ago/);
    assert.match(report, /shallow clone/);
  })) passed++; else failed++;

  if (test('CLI reports signals for a real git repository', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ambition-signals-'));
    try {
      const env = {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      };
      const git = args => {
        const result = spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
        assert.strictEqual(result.status, 0, result.stderr);
      };
      git(['init', '--quiet']);
      git(['commit', '--allow-empty', '--quiet', '--no-verify', '-m', 'feat: first']);
      git(['commit', '--allow-empty', '--quiet', '--no-verify', '-m', 'Revert "feat: first"']);

      const json = spawnSync(process.execPath, [cliPath, '--json', '--cwd', dir], { encoding: 'utf8' });
      assert.strictEqual(json.status, 0, json.stderr);
      const parsed = JSON.parse(json.stdout);
      assert.strictEqual(parsed.overall.commits, 2);
      assert.strictEqual(parsed.overall.reverts, 1);
      assert.strictEqual(parsed.shallow, false);

      const text = spawnSync(process.execPath, [cliPath, '--cwd', dir], { encoding: 'utf8' });
      assert.strictEqual(text.status, 0, text.stderr);
      assert.match(text.stdout, /revert rate 50\.0%/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  })) passed++; else failed++;

  if (test('CLI rejects unknown arguments and fails outside a git repository', () => {
    const bad = spawnSync(process.execPath, [cliPath, '--bogus'], { encoding: 'utf8' });
    assert.strictEqual(bad.status, 2);
    assert.match(bad.stderr, /Unknown argument/);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ambition-signals-nogit-'));
    try {
      const result = spawnSync(process.execPath, [cliPath, '--cwd', dir], {
        encoding: 'utf8',
        env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(dir) },
      });
      assert.strictEqual(result.status, 1);
      assert.match(result.stderr, /git log failed/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  })) passed++; else failed++;

  console.log('\n=== Test Results ===');
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log(`Total:  ${passed + failed}\n`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
