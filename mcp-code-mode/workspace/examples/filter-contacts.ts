// 03 · Filter, combine and count inside the sandbox; return a summary, not the dataset.
import { listContacts } from '#servers/demo-crm/list_contacts.ts';
import { paginate } from '#runtime/loops.ts';
import { countBy, summarize } from '#runtime/filter.ts';

export default async function main() {
  const all = await paginate(
    (cursor) => listContacts({ limit: 50, cursor }),
    (page) => page.contacts,
  );
  const stale = summarize(all, {
    where: (c) => c.stage === 'proposal' && c.lastContactDays > 30,
    select: (c) => ({ id: c.id, name: c.name, email: c.email, company: c.company, days: c.lastContactDays }),
  });
  return { scanned: all.length, byStage: countBy(all, (c) => c.stage), staleProposals: stale };
}
