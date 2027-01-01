/** One person per line: "Name; Mail", "Name, Mail", "Name <Mail>" or copied from a spreadsheet */
export function parsePeople(text: string): { name: string; email: string }[] {
  return text.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const email = /[^\s;,<>]+@[^\s;,<>]+/.exec(line)?.[0] ?? '';
    return { name: line.replace(email, '').replace(/[;,<>\t"]+/g, ' ').replace(/\s+/g, ' ').trim(), email };
  });
}
