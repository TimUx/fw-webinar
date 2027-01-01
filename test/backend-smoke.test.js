const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { test } = require('node:test');
const { startBackend } = require('./helpers');

const PASSWORD = 'richtiges-passwort';
const webinar = {
  id: 'w1',
  title: 'Atemschutz',
  slides: [{ title: 'Eins', content: '', speakerNote: 'Hallo zusammen' }, { title: 'Zwei', speakerNote: '' }],
  questions: [{ question: 'Was?', answers: ['a', 'b'], correctAnswer: 1 }]
};
const files = { 'webinars.json': { webinars: [webinar, { ...webinar, id: 'aus', isActive: false }] } };

async function login(backend, password = PASSWORD) {
  return backend.request('/api/auth/login', { body: { username: 'admin', password } });
}

test('serves health with Helmet headers and enforces API rate limits', async t => {
  const backend = await startBackend(t);
  assert.ok(backend.running, backend.logs());

  const response = await backend.request('/api/health');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(response.headers.get('ratelimit-limit') ?? response.headers.get('x-ratelimit-limit'), '1000');
  assert.equal((await response.json()).status, 'ok');

  const statuses = [];
  for (let i = 0; i < 20; i++) {
    statuses.push(...await Promise.all(Array.from({ length: 50 },
      () => backend.request('/api/health').then(r => r.status))));
  }
  assert.equal(statuses.filter(status => status === 200).length, 999);
  assert.equal(statuses.at(-1), 429);
  // The narration has its own limit
  assert.equal((await backend.request('/api/webinar/x/audio/0')).status, 404);
});

test('refuses to start without a secret JWT_SECRET', async t => {
  for (const JWT_SECRET of ['', 'change-this-to-a-secure-random-string']) {
    const backend = await startBackend(t, { env: { JWT_SECRET } });
    assert.equal(backend.running, false);
    assert.equal(backend.exitCode, 1);
    assert.match(backend.logs(), /JWT_SECRET/);
  }
});

test('the admin password can only be set up once', async t => {
  const backend = await startBackend(t);
  const setup = password => backend.request('/api/auth/setup', { body: { password } });

  assert.equal((await (await login(backend)).json()).setupRequired, true);
  const statuses = (await Promise.all([setup(PASSWORD), setup(PASSWORD)])).map(r => r.status);
  assert.deepEqual(statuses.sort(), [200, 403]);

  assert.equal((await setup('anderes-passwort')).status, 403);
  const failed = await login(backend, 'anderes-passwort');
  assert.equal(failed.status, 401);
  assert.equal((await failed.json()).setupRequired, false);
  assert.equal((await login(backend)).status, 200);
});

test('limits failed logins', async t => {
  const backend = await startBackend(t);
  for (let i = 0; i < 10; i++) assert.equal((await login(backend, 'falsch')).status, 401);
  assert.equal((await login(backend, 'falsch')).status, 429);
});

test('stores all results that are submitted at the same time', async t => {
  const backend = await startBackend(t, { files });
  const responses = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    backend.request('/api/webinar/w1/submit', {
      body: { name: `Person ${i}`, email: 'test@example.org', answers: [1] }
    })));
  assert.ok(responses.every(response => response.status === 200));
  assert.equal((await responses[0].json()).result.passed, true);

  const { results } = JSON.parse(await fs.readFile(path.join(backend.DATA_DIR, 'results.json'), 'utf-8'));
  assert.equal(new Set(results.map(result => result.participantName)).size, 30);
  assert.equal(new Set(results.map(result => result.id)).size, 30);
  assert.deepEqual((await fs.readdir(backend.DATA_DIR)).filter(name => name.endsWith('.tmp')), []);
});

test('hides solutions and deactivated webinars', async t => {
  const backend = await startBackend(t, { files });
  const { questions } = await (await backend.request('/api/webinar/w1')).json();
  assert.deepEqual(questions, [{ question: 'Was?', answers: ['a', 'b'] }]);

  for (const pathname of ['', '/slides-html', '/audio/0']) {
    assert.equal((await backend.request(`/api/webinar/aus${pathname}`)).status, 404, pathname);
  }
  const body = { name: 'A', email: 'a@example.org', answers: [1] };
  assert.equal((await backend.request('/api/webinar/aus/submit', { body })).status, 404);
});

test('serves slide images but not the uploaded presentations', async t => {
  const backend = await startBackend(t);
  for (const name of ['kurs.pptx', 'kurs.pdf', 'bild.png']) {
    await fs.writeFile(path.join(backend.UPLOADS_DIR, name), 'x');
  }
  assert.equal((await backend.request('/uploads/bild.png')).status, 200);
  for (const pathname of ['/uploads/kurs.pptx', '/uploads/kurs.pdf', '/uploads/kurs.pd%66', '/node_modules/express/package.json']) {
    assert.equal((await backend.request(pathname)).status, 404, pathname);
  }
});

test('keeps umlauts in the names of uploaded files', async t => {
  const backend = await startBackend(t);
  await backend.request('/api/auth/setup', { body: { password: PASSWORD } });
  const { token } = await (await login(backend)).json();
  const form = new FormData();
  form.append('pptx', new Blob(['x']), 'Übung Löschzug.pptx');
  const response = await fetch(`${backend.url}/api/admin/pptx/upload`, {
    method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal((await response.json()).filename, 'Übung Löschzug.pptx');
});

test('serves narration by slide and protects the TTS cache', async t => {
  const requests = [];
  const tts = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push([req.url, body && JSON.parse(body)]);
    res.setHeader('Content-Type', req.url === '/synthesize' ? 'audio/mpeg' : 'application/json');
    res.end(req.url === '/synthesize' ? 'MP3' : '{"status":"erfolg"}');
  });
  await new Promise(resolve => tts.listen(0, '127.0.0.1', resolve));
  t.after(() => tts.close());

  const backend = await startBackend(t, {
    files, env: { TTS_SERVICE_URL: `http://127.0.0.1:${tts.address().port}` }
  });

  const audio = await backend.request('/api/webinar/w1/audio/0');
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
  assert.equal(await audio.text(), 'MP3');
  assert.equal((await backend.request('/api/webinar/w1/audio/1')).status, 204);
  assert.equal((await backend.request('/api/webinar/w1/audio/7')).status, 404);
  // Existing webinars are prepared on startup, deactivated ones are not
  assert.deepEqual(requests.find(([url]) => url === '/pregenerate')[1], { texts: ['Hallo zusammen'] });
  assert.deepEqual(requests.find(([url]) => url === '/synthesize')[1], { text: 'Hallo zusammen', live: true });

  const clear = token => backend.request('/api/tts/cache/clear', { method: 'POST', token });
  assert.equal((await clear()).status, 401);
  assert.equal(requests.some(([url]) => url === '/cache/clear'), false);
  await backend.request('/api/auth/setup', { body: { password: PASSWORD } });
  const { token } = await (await login(backend)).json();
  assert.equal((await clear(token)).status, 200);
});
