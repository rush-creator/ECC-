#!/usr/bin/env node
/**
 * CLI for search_tools(): find tools/skills without loading every definition.
 *
 *   node bin/search-tools.ts "send email"                    # detail=description
 *   node bin/search-tools.ts "contacts" --detail name
 *   node bin/search-tools.ts "list_contacts" --detail full --limit 1
 */
import { parseArgs } from 'node:util';
import { search_tools, type Detail } from '../runtime/search-tools.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    detail: { type: 'string', default: 'description' },
    limit: { type: 'string', default: '10' },
  },
});

const detail = values.detail as Detail;
if (!['name', 'description', 'full'].includes(detail)) {
  console.error('--detail must be one of: name | description | full');
  process.exit(2);
}
console.log(JSON.stringify(search_tools(positionals.join(' '), detail, { limit: Number(values.limit) }), null, 2));
