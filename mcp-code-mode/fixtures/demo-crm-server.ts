#!/usr/bin/env node
/**
 * Offline demo MCP server (stdio) used by the examples and the test suite.
 * All data is synthetic: example.com addresses and 555 phone numbers.
 *
 * Tools: list_contacts, get_contact, send_email, start_export, get_export_status, flaky_ping
 */
import { createInterface } from 'node:readline';

type Contact = { id: string; name: string; email: string; phone: string; company: string; stage: string; lastContactDays: number };

const FIRST = ['Ana', 'Ben', 'Chloe', 'Diego', 'Eva', 'Farid', 'Grace', 'Hugo', 'Iris', 'Jun', 'Kai', 'Lena'];
const LAST = ['Lopez', 'Kim', 'Novak', 'Silva', 'Meyer', 'Haddad', 'Park', 'Rossi', 'Tanaka', 'Okafor'];
const COMPANIES = ['Acme', 'Globex', 'Initech', 'Umbrella', 'Hooli'];
const STAGES = ['lead', 'qualified', 'proposal', 'won', 'lost'];

const CONTACTS: Contact[] = Array.from({ length: 120 }, (_, i) => {
  const first = FIRST[i % FIRST.length];
  const last = LAST[(i * 7) % LAST.length];
  return {
    id: `c${String(i + 1).padStart(3, '0')}`,
    name: `${first} ${last}`,
    email: `${first}.${last}${i}@example.com`.toLowerCase(),
    phone: `+1 415-555-${String(1000 + i).slice(-4)}`,
    company: COMPANIES[(i * 3) % COMPANIES.length],
    stage: STAGES[(i + Math.floor(i / 7)) % STAGES.length],
    lastContactDays: (i * 13) % 90,
  };
});

const contactSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    email: { type: 'string', description: 'Primary email address' },
    phone: { type: 'string' },
    company: { type: 'string' },
    stage: { type: 'string', enum: STAGES },
    lastContactDays: { type: 'integer', description: 'Days since the last touch' },
  },
  required: ['id', 'name', 'email', 'phone', 'company', 'stage', 'lastContactDays'],
};

const TOOLS = [
  {
    name: 'list_contacts',
    description: 'List CRM contacts, 50 per page by default. Filter by company or stage. Use nextCursor to page.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Exact company name' },
        stage: { type: 'string', enum: STAGES },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        cursor: { type: 'string', description: 'Cursor from a previous page' },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        contacts: { type: 'array', items: contactSchema },
        total: { type: 'integer' },
        nextCursor: { type: ['string', 'null'] },
      },
      required: ['contacts', 'total', 'nextCursor'],
    },
  },
  {
    name: 'get_contact',
    description: 'Fetch one contact by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    outputSchema: contactSchema,
  },
  {
    name: 'send_email',
    description: 'Queue an email to a contact. `to` must be a real email address.',
    inputSchema: {
      type: 'object',
      properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } },
      required: ['to', 'subject', 'body'],
    },
    outputSchema: {
      type: 'object',
      properties: { status: { const: 'queued' }, to: { type: 'string' }, messageId: { type: 'string' } },
      required: ['status', 'to', 'messageId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'start_export',
    description: 'Start an asynchronous CSV export of all contacts. Poll get_export_status until state is "done".',
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'] },
  },
  {
    name: 'get_export_status',
    description: 'Status of an export job.',
    inputSchema: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'] },
    outputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string' },
        state: { type: 'string', enum: ['pending', 'done'] },
        progress: { type: 'number' },
        rowCount: { type: 'integer' },
      },
      required: ['jobId', 'state', 'progress'],
    },
  },
  {
    name: 'flaky_ping',
    description: 'Fails the first two calls, then succeeds (demonstrates retries). No outputSchema on purpose.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const jobs = new Map<string, number>();
let flaky = 0;

function call(name: string, args: Record<string, unknown>): { structured?: unknown; text?: string; isError?: boolean } {
  switch (name) {
    case 'list_contacts': {
      const rows = CONTACTS.filter((c) => (!args.company || c.company === args.company) && (!args.stage || c.stage === args.stage));
      const start = Number(args.cursor ?? 0);
      const limit = Math.min(Number(args.limit ?? 50), 200);
      const page = rows.slice(start, start + limit);
      const next = start + limit < rows.length ? String(start + limit) : null;
      return { structured: { contacts: page, total: rows.length, nextCursor: next } };
    }
    case 'get_contact': {
      const c = CONTACTS.find((x) => x.id === args.id);
      return c ? { structured: c } : { text: `contact ${String(args.id)} not found`, isError: true };
    }
    case 'send_email': {
      const to = String(args.to ?? '');
      if (!/^[^@\s[\]]+@[^@\s]+\.[a-z]{2,}$/i.test(to)) return { text: `invalid recipient: ${to}`, isError: true };
      if (!CONTACTS.some((c) => c.email === to)) return { text: `unknown recipient: ${to}`, isError: true };
      return { structured: { status: 'queued', to, messageId: `m-${Date.now().toString(36)}` } };
    }
    case 'start_export': {
      const jobId = `job-${jobs.size + 1}`;
      jobs.set(jobId, 0);
      return { structured: { jobId } };
    }
    case 'get_export_status': {
      const id = String(args.jobId);
      if (!jobs.has(id)) return { text: `unknown job ${id}`, isError: true };
      const polls = (jobs.get(id) ?? 0) + 1;
      jobs.set(id, polls);
      const done = polls >= 3;
      return { structured: { jobId: id, state: done ? 'done' : 'pending', progress: done ? 1 : polls / 3, ...(done ? { rowCount: CONTACTS.length } : {}) } };
    }
    case 'flaky_ping':
      flaky++;
      return flaky <= 2 ? { text: `temporary failure (attempt ${flaky})`, isError: true } : { text: JSON.stringify({ pong: true, attempts: flaky }) };
    default:
      return { text: `unknown tool ${name}`, isError: true };
  }
}

function send(msg: unknown): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg: { id?: number | string; method?: string; params?: Record<string, unknown> };
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id === undefined) return; // notification
  switch (msg.method) {
    case 'initialize':
      send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'demo-crm', version: '1.0.0' } } });
      break;
    case 'ping':
      send({ jsonrpc: '2.0', id: msg.id, result: {} });
      break;
    case 'tools/list':
      send({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } });
      break;
    case 'tools/call': {
      const r = call(String(msg.params?.name), (msg.params?.arguments ?? {}) as Record<string, unknown>);
      const text = r.text ?? JSON.stringify(r.structured);
      send({
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'text', text }], ...(r.structured !== undefined ? { structuredContent: r.structured } : {}), ...(r.isError ? { isError: true } : {}) },
      });
      break;
    }
    default:
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
  }
});
