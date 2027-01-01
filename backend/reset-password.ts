/** Set a new admin password: node backend/reset-password.ts */
import { createInterface } from 'node:readline/promises';
import { setPassword } from './auth.ts';
import { closeDatabase } from './db.ts';

const input = createInterface({ input: process.stdin, output: process.stdout });
const password = await input.question('Neues Admin-Passwort (mindestens 8 Zeichen): ');
input.close();
try {
  await setPassword(password);
  console.log('Das Passwort ist geändert. Alle Anmeldungen wurden beendet.');
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
closeDatabase();
