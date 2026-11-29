// 05 · The script only sees [EMAIL_n] tokens. Passing a token to another tool works:
// the host swaps the real address back in on the way to the MCP server.
import { getContact } from '#servers/demo-crm/get_contact.ts';
import { sendEmail } from '#servers/demo-crm/send_email.ts';

export default async function main() {
  const contact = await getContact({ id: 'c007' });
  console.log('script sees:', contact.email, contact.phone);
  const receipt = await sendEmail({ to: contact.email, subject: 'Follow-up', body: `Hi ${contact.name}, checking in.` });
  return { contact, receipt };
}
