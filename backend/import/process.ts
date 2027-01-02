import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

/** Run a program without a shell. Rejects on errors and after the timeout. */
export async function runProgram(
  command: string, args: string[], { timeout = 180_000, env = {} }: { timeout?: number; env?: Record<string, string> } = {}
): Promise<void> {
  try {
    await execute(command, args, { timeout, maxBuffer: 10 * 1024 * 1024, env: { ...process.env, ...env } });
  } catch (error) {
    const { code, killed, stderr } = error as { code?: string | number; killed?: boolean; stderr?: string };
    if (code === 'ENOENT') throw new Error(`Das Programm "${command}" ist nicht installiert.`);
    if (killed) throw new Error(`"${command}" hat zu lange gebraucht.`);
    console.error(`${command} failed (${code}):`, stderr);
    throw new Error(`"${command}" wurde mit einem Fehler beendet.`);
  }
}
