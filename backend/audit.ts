import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.ts';

/** Write an entry to the audit log. Never fails, the log must not stop the application. */
export async function logAudit(action: string, user: string | undefined, message: string): Promise<void> {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), action, user, message });
  await fs.appendFile(path.join(config.dataDir, 'audit.log'), line + '\n')
    .catch(error => console.error('Failed to write audit log:', error));
}
