const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const TEST_ENV = { JWT_SECRET: 'nur-fuer-tests', TTS_SERVICE_URL: 'http://127.0.0.1:9' };

async function findAvailablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

/**
 * Start the real backend with its own data directory.
 * @param {Object} options.files - JSON files for the data directory
 * @param {Object} options.env - Additional environment variables
 */
async function startBackend(t, { files = {}, env = {} } = {}) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fw-webinar-test-'));
  const dirs = { DATA_DIR: path.join(rootDir, 'data'), UPLOADS_DIR: path.join(rootDir, 'uploads') };
  for (const dir of Object.values(dirs)) await fs.mkdir(dir);
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dirs.DATA_DIR, name), JSON.stringify(content));
  }

  const port = await findAvailablePort();
  const logs = [];
  const child = spawn(process.execPath, ['backend/server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, ...TEST_ENV, ...dirs, PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.stdout.on('data', chunk => logs.push(chunk.toString()));
  child.stderr.on('data', chunk => logs.push(chunk.toString()));

  t.after(async () => {
    child.kill('SIGTERM');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timeout);
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 10_000;
  let running = false;
  while (!running && child.exitCode === null && Date.now() < deadline) {
    running = await fetch(url).then(() => true, () => delay(50).then(() => false));
  }

  const request = (pathname, { body, token, ...options } = {}) => fetch(url + pathname, {
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    ...options,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` })
    }
  });
  return { ...dirs, request, url, running, exitCode: child.exitCode, logs: () => logs.join('') };
}

module.exports = { startBackend, TEST_ENV };
