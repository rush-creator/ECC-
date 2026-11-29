/**
 * 05 · Privacy by default.
 *
 * The host replaces every private value ({CAMPOS_PRIVADOS}) in tool results with a
 * stable token such as [EMAIL_1] or [PHONE_1] before the sandbox sees it, and swaps
 * tokens back to real values in tool *arguments*. Real values only ever travel
 * host -> MCP server; the sandbox and the model see identifiers.
 *
 * The vault lives in the host process and is persisted to .state/vault.json
 * (mode 0600, git-ignored, outside the sandbox's readable paths) so tokens stay
 * stable across runs.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { PrivacyConfig } from './config.ts';

type Detector = { label: string; regex: RegExp; validate?: (match: string) => boolean; priority: number };

const PRIORITY: Record<string, number> = { credit_card: 0, email: 1, phone: 3 };

const digitCount = (s: string): number => (s.match(/\d/g) ?? []).length;

function luhn(s: string): boolean {
  const digits = s.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

const BUILTINS: Record<string, { regex: RegExp; validate?: (m: string) => boolean }> = {
  email: { regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  phone: {
    regex: /(?<![\w+])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?\d{2,4}[\s.-]\d{3,4}(?:[\s.-]\d{3,4})?(?!\w)/g,
    validate: (m) => digitCount(m) >= 9 && digitCount(m) <= 15,
  },
  // 13-19 digits starting 2-6 (Visa/MC/Amex/Discover/JCB), plain or grouped with one consistent separator.
  credit_card: { regex: /(?<![\w.-])[2-6]\d{3}([ -]?)\d{4}\1\d{4}\1\d{1,7}(?![\w.-])/g, validate: luhn },
};

export const TOKEN_RE = /\[([A-Z][A-Z0-9_]*)_(\d+)\]/g;
const WHOLE_TOKEN_RE = /^\[[A-Z][A-Z0-9_]*_\d+\]$/;

type VaultFile = { version: 1; counters: Record<string, number>; entries: Array<[token: string, value: string]> };

export class PrivacyVault {
  private readonly enabled: boolean;
  private readonly detectors: Detector[] = [];
  private readonly keyLabels = new Map<string, string>();
  private readonly byToken = new Map<string, string>();
  private readonly byValue = new Map<string, string>();
  private counters: Record<string, number> = {};
  private readonly file: string | undefined;
  private dirty = false;
  tokenizedCount = 0;

  constructor(config: PrivacyConfig, file?: string) {
    this.enabled = config.enabled;
    this.file = file;
    for (const [label, rule] of Object.entries(config.fields)) {
      if (!/^[A-Z][A-Z0-9_]*$/.test(label)) throw new Error(`privacy label "${label}" must be UPPER_SNAKE_CASE`);
      for (const key of rule.keys ?? []) this.keyLabels.set(key.toLowerCase(), label);
      if (rule.pattern) {
        const builtin = BUILTINS[rule.pattern];
        if (!builtin) throw new Error(`unknown privacy pattern "${rule.pattern}" (use ${Object.keys(BUILTINS).join(', ')} or "regex")`);
        this.detectors.push({ label, regex: new RegExp(builtin.regex.source, 'g'), validate: builtin.validate, priority: PRIORITY[rule.pattern] ?? 2 });
      }
      if (rule.regex) this.detectors.push({ label, regex: new RegExp(rule.regex, 'g'), priority: 2 });
    }
    // Most specific detectors first, so a card number is not half-eaten by the phone pattern.
    this.detectors.sort((a, b) => a.priority - b.priority);
    if (file && existsSync(file)) this.load(file);
  }

  /** Real value -> token (stable: the same value always yields the same token). */
  tokenFor(label: string, value: string): string {
    const key = `${label}\u0000${value}`;
    const existing = this.byValue.get(key);
    this.tokenizedCount++;
    if (existing) return existing;
    const n = (this.counters[label] ?? 0) + 1;
    this.counters[label] = n;
    const token = `[${label}_${n}]`;
    this.byValue.set(key, token);
    this.byToken.set(token, value);
    this.dirty = true;
    return token;
  }

  /** Deeply replaces private data in a tool result. */
  tokenize<T>(value: T): T {
    if (!this.enabled) return value;
    return this.walk(value, undefined) as T;
  }

  tokenizeString(text: string): string {
    if (!this.enabled) return text;
    let out = text;
    for (const det of this.detectors) {
      det.regex.lastIndex = 0;
      out = out.replace(det.regex, (match) => (det.validate && !det.validate(match) ? match : this.tokenFor(det.label, match)));
    }
    return out;
  }

  /** Deeply swaps known tokens back to real values (used on tool arguments). */
  detokenize<T>(value: T): T {
    if (!this.enabled) return value;
    const visit = (v: unknown): unknown => {
      if (typeof v === 'string') return v.replace(TOKEN_RE, (tok) => this.byToken.get(tok) ?? tok);
      if (Array.isArray(v)) return v.map(visit);
      if (v && typeof v === 'object') {
        return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, visit(x)]));
      }
      return v;
    };
    return visit(value) as T;
  }

  save(): void {
    if (!this.file || !this.dirty) return;
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const data: VaultFile = { version: 1, counters: this.counters, entries: [...this.byToken.entries()] };
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, this.file);
    try {
      chmodSync(this.file, 0o600);
    } catch {
      /* not supported on every platform */
    }
    this.dirty = false;
  }

  private load(file: string): void {
    const data = JSON.parse(readFileSync(file, 'utf8')) as VaultFile;
    this.counters = data.counters ?? {};
    for (const [token, value] of data.entries ?? []) {
      this.byToken.set(token, value);
      const label = token.slice(1, token.lastIndexOf('_'));
      this.byValue.set(`${label}\u0000${value}`, token);
    }
  }

  private walk(v: unknown, keyLabel: string | undefined): unknown {
    if (v === null || v === undefined) return v;
    if (keyLabel && (typeof v === 'string' || typeof v === 'number')) {
      const s = String(v);
      return s === '' || WHOLE_TOKEN_RE.test(s) ? s : this.tokenFor(keyLabel, s);
    }
    if (typeof v === 'string') return this.tokenizeString(v);
    if (Array.isArray(v)) return v.map((x) => this.walk(x, keyLabel));
    if (typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        out[k] = this.walk(x, this.keyLabels.get(k.toLowerCase()));
      }
      return out;
    }
    return v;
  }
}
