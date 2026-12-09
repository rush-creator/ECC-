'use strict';

/**
 * Verification signals derived from git history.
 *
 * The idea: only raise ambition (bigger agent tasks, more parallel work) as fast
 * as your checks keep up. The revert rate is the cheapest "slop meter" a
 * repository already has, and the share of fix commits shows how much effort
 * goes into reworking recent output. Both are tracked per week so a climbing
 * trend is visible before it becomes a habit.
 */

const FIELD_SEP = '\x1f';
const RECORD_SEP = '\x1e';
const GIT_LOG_FORMAT = `%H${FIELD_SEP}%aI${FIELD_SEP}%s${RECORD_SEP}`;

const REVERT_PATTERN = /^(revert(\([^)]*\))?!?:|revert ")/i;
const FIX_PATTERN = /^fix(\([^)]*\))?!?:/i;

function parseGitLog(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }
  return text
    .split(RECORD_SEP)
    .map(record => record.replace(/^\s+/, ''))
    .filter(record => record.length > 0)
    .map(record => {
      const [hash, date, ...subjectParts] = record.split(FIELD_SEP);
      return { hash, date, subject: subjectParts.join(FIELD_SEP).trim() };
    })
    .filter(commit => commit.hash && commit.date && !Number.isNaN(Date.parse(commit.date)));
}

function classifyCommit(subject) {
  const text = String(subject || '').trim();
  if (REVERT_PATTERN.test(text)) {
    return 'revert';
  }
  if (FIX_PATTERN.test(text)) {
    return 'fix';
  }
  return 'other';
}

function weekStart(isoDate) {
  const date = new Date(isoDate);
  const day = date.getUTCDay();
  const offset = (day + 6) % 7; // Monday-based weeks
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - offset));
  return monday.toISOString().slice(0, 10);
}

function ratio(part, whole) {
  return whole === 0 ? 0 : part / whole;
}

function summarize(commits) {
  const counts = { commits: commits.length, reverts: 0, fixes: 0 };
  for (const commit of commits) {
    const kind = classifyCommit(commit.subject);
    if (kind === 'revert') counts.reverts += 1;
    if (kind === 'fix') counts.fixes += 1;
  }
  return {
    ...counts,
    revertRate: ratio(counts.reverts, counts.commits),
    fixShare: ratio(counts.fixes, counts.commits),
  };
}

function computeSignals(commits) {
  const list = Array.isArray(commits) ? commits : [];
  const byWeek = new Map();
  for (const commit of list) {
    const key = weekStart(commit.date);
    if (!byWeek.has(key)) byWeek.set(key, []);
    byWeek.get(key).push(commit);
  }
  const weeks = [...byWeek.keys()]
    .sort()
    .map(week => ({ week, ...summarize(byWeek.get(week)) }));

  // Trend: compare the revert rate of the newer half of the window with the
  // older half. Too few weeks means there is nothing to compare yet.
  let trend = 'insufficient-data';
  if (weeks.length >= 4) {
    const middle = Math.floor(weeks.length / 2);
    const older = summarize(weeks.slice(0, middle).flatMap(w => byWeek.get(w.week)));
    const newer = summarize(weeks.slice(middle).flatMap(w => byWeek.get(w.week)));
    const delta = newer.revertRate - older.revertRate;
    trend = delta > 0.01 ? 'rising' : delta < -0.01 ? 'falling' : 'flat';
  }

  return { overall: summarize(list), weeks, trend };
}

function formatPercent(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function formatReport(signals, { since, shallow } = {}) {
  const { overall, weeks, trend } = signals;
  const lines = [];
  lines.push(`Verification signals${since ? ` (since ${since})` : ''}`);
  if (shallow) {
    lines.push('Note: shallow clone, so older history may be missing. Run `git fetch --unshallow` for full numbers.');
  }
  lines.push('');
  lines.push(`Commits (no merges): ${overall.commits}`);
  lines.push(`Reverts:             ${overall.reverts}  (revert rate ${formatPercent(overall.revertRate)})`);
  lines.push(`Fix commits:         ${overall.fixes}  (fix share ${formatPercent(overall.fixShare)})`);
  lines.push(`Revert-rate trend:   ${trend}`);
  if (weeks.length > 0) {
    lines.push('');
    lines.push('Week of      commits  reverts  revert%    fix%');
    for (const w of weeks) {
      lines.push(
        `${w.week}  ${String(w.commits).padStart(7)}  ${String(w.reverts).padStart(7)}  `
        + `${formatPercent(w.revertRate).padStart(7)}  ${formatPercent(w.fixShare).padStart(6)}`
      );
    }
  }
  if (trend === 'rising') {
    lines.push('');
    lines.push('Revert rate is climbing: step back a level and add the checks you skipped before taking on bigger tasks.');
  }
  return lines.join('\n');
}

module.exports = {
  GIT_LOG_FORMAT,
  parseGitLog,
  classifyCommit,
  weekStart,
  computeSignals,
  formatReport,
};
