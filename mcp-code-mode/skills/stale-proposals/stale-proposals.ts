// Example skill: proposals nobody has touched in `minDays`, grouped by company.
import { listContacts, type ListContactsOutput } from '#servers/demo-crm/list_contacts.ts';
import { countBy, summarize } from '#runtime/filter.ts';
import { paginate } from '#runtime/loops.ts';

type Contact = ListContactsOutput['contacts'][number];

export async function staleProposals(minDays = 30, limit = 5) {
  const proposals: Contact[] = await paginate(
    (cursor) => listContacts({ stage: 'proposal', limit: 100, cursor }),
    (page) => page.contacts,
  );
  const stale = proposals.filter((c) => c.lastContactDays >= minDays);
  return {
    byCompany: countBy(stale, (c) => c.company),
    oldest: summarize([...stale].sort((a, b) => b.lastContactDays - a.lastContactDays), {
      limit,
      select: (c) => ({ id: c.id, name: c.name, email: c.email, company: c.company, days: c.lastContactDays }),
    }),
  };
}

export default function main() {
  return staleProposals();
}
