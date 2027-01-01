import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dir = (name: string, fallback: string) => path.resolve(process.env[name] || path.join(root, fallback));

export const config = {
  port: Number(process.env.PORT) || 3000,
  jwtSecret: process.env.JWT_SECRET?.trim() || '',
  /** Public address, needed for links in mails. Without it the address of the request is used. */
  publicUrl: process.env.PUBLIC_URL?.replace(/\/+$/, '') || '',
  ttsUrl: process.env.TTS_SERVICE_URL || 'http://localhost:5000',
  dataDir: dir('DATA_DIR', 'data'),
  uploadsDir: dir('UPLOADS_DIR', 'uploads'),
  assetsDir: dir('ASSETS_DIR', 'assets'),
  frontendDir: path.join(root, 'frontend/dist')
};

/** Describe why the server must not start, or null. Example values start with "change-this". */
export function getConfigProblem(): string | null {
  if (!config.jwtSecret) return 'JWT_SECRET ist nicht gesetzt.';
  if (config.jwtSecret.startsWith('change-this')) return 'JWT_SECRET enthält noch den Beispielwert.';
  return null;
}
