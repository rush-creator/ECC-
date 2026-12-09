#!/usr/bin/env node
'use strict';

/**
 * Report verification signals (revert rate, fix share, weekly trend) from git.
 *
 * Usage:
 *   node scripts/ambition-signals.js [--since "90 days ago"] [--json] [--cwd <dir>]
 */

const { spawnSync } = require('child_process');
const {
  GIT_LOG_FORMAT,
  parseGitLog,
  computeSignals,
  formatReport,
} = require('./lib/ambition-signals');

function parseArgs(argv) {
  const options = { since: '90 days ago', json: false, cwd: process.cwd() };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      options.json = true;
    } else if (arg === '--since' && argv[i + 1]) {
      options.since = argv[i + 1];
      i += 1;
    } else if (arg === '--cwd' && argv[i + 1]) {
      options.cwd = argv[i + 1];
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function git(args, cwd) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`[ambition-signals] ${error.message}\n`);
    process.exit(2);
  }
  if (options.help) {
    process.stdout.write('Usage: node scripts/ambition-signals.js [--since "90 days ago"] [--json] [--cwd <dir>]\n');
    return;
  }

  const log = git(['log', '--no-merges', `--since=${options.since}`, `--format=${GIT_LOG_FORMAT}`], options.cwd);
  if (log.status !== 0) {
    process.stderr.write(`[ambition-signals] git log failed: ${(log.stderr || '').trim()}\n`);
    process.exit(1);
  }
  const shallow = git(['rev-parse', '--is-shallow-repository'], options.cwd).stdout.trim() === 'true';
  const signals = computeSignals(parseGitLog(log.stdout));

  if (options.json) {
    process.stdout.write(`${JSON.stringify({ since: options.since, shallow, ...signals }, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatReport(signals, { since: options.since, shallow })}\n`);
  }
}

main();
