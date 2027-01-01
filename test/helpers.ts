import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

export const PASSWORD = 'richtiges-passwort';
const delay = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));

async function findAvailablePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise(resolve => server.close(resolve));
  return port;
}

interface Options { files?: Record<string, unknown>; env?: Record<string, string>; rootDir?: string }
interface RequestOptions { body?: unknown; method?: string; token?: string }

/** Start the real server with its own directories */
export async function startServer(t: TestContext, { files = {}, env = {}, rootDir }: Options = {}) {
  const root = rootDir ?? await fs.mkdtemp(path.join(os.tmpdir(), 'fw-webinar-test-'));
  const dirs = { DATA_DIR: path.join(root, 'data'), UPLOADS_DIR: path.join(root, 'uploads'), ASSETS_DIR: path.join(root, 'assets') };
  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dirs.DATA_DIR, name), JSON.stringify(content));
  }

  const port = await findAvailablePort();
  const logs: string[] = [];
  const child = spawn(process.execPath, ['backend/server.ts'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: {
      ...process.env, JWT_SECRET: 'nur-fuer-tests', TTS_SERVICE_URL: 'http://127.0.0.1:9', ...dirs, PORT: String(port), ...env
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.stdout.on('data', chunk => logs.push(chunk.toString()));
  child.stderr.on('data', chunk => logs.push(chunk.toString()));
  const stop = async () => {
    child.kill('SIGTERM');
    await exited;
  };
  t.after(async () => {
    await stop();
    await fs.rm(root, { recursive: true, force: true });
  });

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 10_000;
  let running = false;
  while (!running && child.exitCode === null && Date.now() < deadline) {
    running = await fetch(`${url}/api/health`).then(() => true, () => delay(50).then(() => false));
  }

  const request = (pathname: string, { body, method, token }: RequestOptions = {}) => fetch(url + pathname, {
    method: method ?? (body ? 'POST' : 'GET'),
    redirect: 'manual',
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body !== undefined && !(body instanceof FormData) && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` })
    }
  });
  return { root, ...dirs, url, request, running, stop, exitCode: child.exitCode, logs: () => logs.join('') };
}

export type TestServer = Awaited<ReturnType<typeof startServer>>;

/** Set the admin password and return a function for requests as administrator */
export async function signIn(server: TestServer) {
  const response = await server.request('/api/auth/setup', { body: { password: PASSWORD } });
  const { token } = await response.json() as { token: string };
  const admin = async <T = any>(pathname: string, options: RequestOptions = {}): Promise<{ status: number; body: T }> => {
    const answer = await server.request(`/api/admin${pathname}`, { ...options, token });
    const text = await answer.text();
    return { status: answer.status, body: (text ? JSON.parse(text) : null) as T };
  };
  return { token, admin };
}

export const slide = (id: string, more = {}) => ({
  id, title: `Folie ${id}`, image: null, content: { type: 'doc', content: [] }, note: `Text ${id}`,
  noteSource: 'manual', recording: null, sourceKey: null, sourceText: null, ...more
});

export const DOCUMENT = {
  title: 'Atemschutz',
  description: 'Jährliche Unterweisung',
  slides: [slide('a'), slide('b', { note: '' })],
  questions: [
    { id: 'q1', question: 'Was prüfen?', answers: ['Nichts', 'Druck'], correctAnswer: 1 },
    { id: 'q2', question: 'Wann?', answers: ['Vorher', 'Nie'], correctAnswer: 0 }
  ],
  passPercent: 70,
  minSeconds: 0
};

type Admin = Awaited<ReturnType<typeof signIn>>['admin'];

/** Create a webinar with the given document and publish it. Returns its id. */
export async function publish(admin: Admin, document: object = DOCUMENT): Promise<string> {
  const { body: { id, version } } = await admin('/webinars', { body: { title: 'x' } });
  const saved = await admin(`/webinars/${id}`, { method: 'PUT', body: { version, draft: document } });
  const published = await admin(`/webinars/${id}/publish`, { body: { version: saved.body.version } });
  if (published.status !== 200) throw new Error(JSON.stringify(published));
  return id;
}

/** Small server that records the requests of the backend */
export async function startFakeService(t: TestContext, answer: (url: string, body: any) => { type: string; body: string; headers?: Record<string, string> }) {
  const requests: [string, any][] = [];
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : undefined;
    requests.push([req.url!, body]);
    const result = answer(req.url!, body);
    res.writeHead(200, { 'Content-Type': result.type, ...result.headers }).end(result.body);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

export async function waitFor<T>(read: () => Promise<T | false | null | undefined>): Promise<T> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await delay(50);
  }
  throw new Error('Zeitüberschreitung');
}
