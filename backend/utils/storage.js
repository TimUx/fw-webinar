const fs = require('fs').promises;
const path = require('path');
const { randomUUID } = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../../data');

// Pending write per file. All instances for the same file share one queue.
const writeQueues = new Map();

/**
 * Run tasks for the same file one after another, so that a read-modify-write
 * cycle never works on data another request is about to replace.
 */
function runExclusive(filepath, task) {
  const previous = writeQueues.get(filepath) || Promise.resolve();
  const current = previous.then(task, task);
  writeQueues.set(filepath, current);
  const cleanup = () => {
    if (writeQueues.get(filepath) === current) writeQueues.delete(filepath);
  };
  current.then(cleanup, cleanup);
  return current;
}

/**
 * Replace the file in one step, so that a crash never leaves half a file behind.
 */
async function writeJsonAtomic(filepath, data) {
  await fs.mkdir(path.dirname(filepath), { recursive: true });
  const tempPath = `${filepath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf-8');
    const existing = await fs.stat(filepath).catch(() => null);
    if (existing) await fs.chmod(tempPath, existing.mode);
    await fs.rename(tempPath, filepath);
  } catch (error) {
    await fs.rm(tempPath, { force: true });
    throw error;
  }
}

/**
 * Storage utility for file-based JSON storage
 */
class Storage {
  constructor(filename) {
    this.filepath = path.join(DATA_DIR, filename);
  }

  async read() {
    try {
      const data = await fs.readFile(this.filepath, 'utf-8');
      return JSON.parse(data);
    } catch (error) {
      if (error.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async write(data) {
    await runExclusive(this.filepath, () => writeJsonAtomic(this.filepath, data));
  }

  async update(updateFn) {
    return runExclusive(this.filepath, async () => {
      const data = await this.read() || {};
      const updated = await updateFn(data);
      await writeJsonAtomic(this.filepath, updated);
      return updated;
    });
  }

  async append(array, item) {
    return this.update(data => {
      if (!data[array]) data[array] = [];
      data[array].push(item);
      return data;
    });
  }
}

// Initialize default data files
async function initializeStorage() {
  const files = {
    'users.json': { admin: { username: 'admin', passwordHash: '', createdAt: new Date().toISOString() } },
    'settings.json': { 
      headerTitle: 'Webinar Platform',
      logoPath: null,
      createdAt: new Date().toISOString()
    },
    'smtp.json': {
      host: '',
      port: 587,
      username: '',
      password: '',
      secure: false,
      from: ''
    },
    'webinars.json': { webinars: [] },
    'results.json': { results: [] }
  };

  await fs.mkdir(DATA_DIR, { recursive: true });

  for (const [filename, defaultData] of Object.entries(files)) {
    const filepath = path.join(DATA_DIR, filename);
    await runExclusive(filepath, async () => {
      try {
        await fs.access(filepath);
      } catch {
        await writeJsonAtomic(filepath, defaultData);
      }
    });
  }
}

// Initialize on module load
initializeStorage().catch(console.error);

module.exports = { Storage, initializeStorage };
