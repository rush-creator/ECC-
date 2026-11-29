// Combines two real MCP servers (memory + filesystem) and search_tools() from inside the sandbox.
import { search_tools } from '#runtime/search-tools.ts';
import { createEntities } from '#servers/memory/create_entities.ts';
import { searchNodes } from '#servers/memory/search_nodes.ts';
import { writeFile } from '#servers/filesystem/write_file.ts';
import { listDirectory } from '#servers/filesystem/list_directory.ts';

export default async function main() {
  const found = search_tools('knowledge graph search', 'name', { limit: 3 });
  await createEntities({ entities: [{ name: 'code-mode-demo', entityType: 'note', observations: ['owner: ops@example.com'] }] });
  const nodes = await searchNodes({ query: 'code-mode-demo' });
  await writeFile({ path: 'examples/.hello.txt', content: 'hello from the sandbox' });
  const listing = await listDirectory({ path: 'examples' });
  return { found: found.results, nodes, listing };
}
