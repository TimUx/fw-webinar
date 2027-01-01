import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import type { PublicWebinar, Result, SubmitResponse } from '../shared/types.ts';
import { createPdf } from './files.ts';
import {
  DOCUMENT, PASSWORD, publish, signIn, slide, startFakeService, startServer, waitFor, type TestServer
} from './helpers.ts';

const login = (server: TestServer, password = PASSWORD) =>
  server.request('/api/auth/login', { body: { username: 'admin', password } });

async function submit(server: TestServer, id: string, more = {}, query = '') {
  const webinar = await (await server.request(`/api/webinars/${id}${query}`)).json() as PublicWebinar;
  return server.request(`/api/webinars/${id}/results${query}`, {
    body: {
      name: 'Kim', email: 'kim@example.org', confirmed: true, quizVersion: webinar.quizVersion,
      answers: { q1: 1, q2: 0 }, ...more
    }
  });
}

test('serves health with security headers and limits requests', async t => {
  const server = await startServer(t);
  assert.ok(server.running, server.logs());
  const response = await server.request('/api/health');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-security-policy')!, /script-src 'self'/);

  const statuses: number[] = [];
  for (let i = 0; i < 20; i++) {
    statuses.push(...await Promise.all(Array.from({ length: 50 },
      () => server.request('/api/health').then(({ status }) => status))));
  }
  assert.ok(statuses.slice(0, 900).every(status => status === 200));
  assert.equal(statuses.at(-1), 429);
  // Narration and administration have their own limits
  assert.equal((await server.request('/api/webinars/x/slides/y/audio')).status, 404);
  assert.equal((await server.request('/api/admin/webinars')).status, 401);
});

test('refuses to start without a secret JWT_SECRET', async t => {
  for (const JWT_SECRET of ['', 'change-this-to-a-secure-random-string']) {
    const server = await startServer(t, { env: { JWT_SECRET } });
    assert.equal(server.running, false);
    assert.equal(server.exitCode, 1);
    assert.match(server.logs(), /JWT_SECRET/);
  }
});

test('the admin password can only be set up once', async t => {
  const server = await startServer(t);
  const setup = (password: string) => server.request('/api/auth/setup', { body: { password } });
  assert.deepEqual(await (await server.request('/api/auth/status')).json(), { setupRequired: true });
  const statuses = (await Promise.all([setup(PASSWORD), setup(PASSWORD)])).map(({ status }) => status);
  assert.deepEqual(statuses.sort(), [200, 403]);
  assert.equal((await setup('anderes-passwort')).status, 403);
  assert.equal((await login(server, 'anderes-passwort')).status, 401);
  assert.equal((await login(server)).status, 200);
});

test('limits failed logins', async t => {
  const server = await startServer(t);
  for (let i = 0; i < 10; i++) assert.equal((await login(server, 'falsch')).status, 401);
  assert.equal((await login(server, 'falsch')).status, 429);
});

test('changing the password ends other sessions', async t => {
  const server = await startServer(t);
  const { token, admin } = await signIn(server);
  assert.equal((await admin('/password', { method: 'PUT', body: { currentPassword: 'falsch', newPassword: 'neues-passwort' } })).status, 403);
  const changed = await admin('/password', { method: 'PUT', body: { currentPassword: PASSWORD, newPassword: 'neues-passwort' } });
  assert.equal((await server.request('/api/admin/webinars', { token })).status, 401);
  assert.equal((await server.request('/api/admin/webinars', { token: changed.body.token })).status, 200);
});

test('every admin address needs a login', async t => {
  const server = await startServer(t);
  for (const pathname of ['/webinars', '/results', '/settings', '/webinars/x', '/webinars/x/preview', '/webinars/x/invitations']) {
    assert.equal((await server.request(`/api/admin${pathname}`)).status, 401, pathname);
  }
});

test('changes become visible only after publishing', async t => {
  const server = await startServer(t);
  const { admin } = await signIn(server);
  const created = await admin('/webinars', { body: { title: 'Neu' } });
  const { id } = created.body;
  assert.equal((await server.request(`/api/webinars/${id}`)).status, 404);
  const empty = await admin(`/webinars/${id}/publish`, { body: { version: 1 } });
  assert.equal(empty.status, 422);
  assert.deepEqual(empty.body.problems, ['Das Webinar hat noch keine Folien.']);

  const first = await admin(`/webinars/${id}`, { method: 'PUT', body: { version: 1, draft: DOCUMENT } });
  const conflict = await admin(`/webinars/${id}`, { method: 'PUT', body: { version: 1, draft: DOCUMENT } });
  assert.deepEqual([first.status, conflict.status], [200, 409]);
  await admin(`/webinars/${id}/publish`, { body: { version: first.body.version } });
  await admin(`/webinars/${id}`, {
    method: 'PUT', body: { version: first.body.version, draft: { ...DOCUMENT, title: 'Entwurf' } }
  });

  const webinar = await (await server.request(`/api/webinars/${id}`)).json() as PublicWebinar;
  assert.equal(webinar.title, 'Atemschutz');
  assert.deepEqual(webinar.questions[0], { id: 'q1', question: 'Was prüfen?', answers: ['Nichts', 'Druck'] });
  assert.equal(JSON.stringify(webinar).includes('correctAnswer'), false);
  assert.equal((await admin(`/webinars/${id}/preview`)).body.title, 'Entwurf');
  assert.equal((await admin(`/webinars/${id}`)).body.hasChanges, true);

  await admin(`/webinars/${id}`, { method: 'PATCH', body: { active: false } });
  assert.equal((await server.request(`/api/webinars/${id}`)).status, 404);
  assert.equal((await submit(server, id)).status, 404);
  assert.deepEqual(await (await server.request('/api/webinars')).json(), []);
});

test('stores all results that are submitted at the same time', async t => {
  const server = await startServer(t);
  const { admin } = await signIn(server);
  const id = await publish(admin);
  const responses = await Promise.all(Array.from({ length: 40 }, (_, i) => submit(server, id, { name: `Person ${i}` })));
  assert.ok(responses.every(({ status }) => status === 201));
  const { body } = await admin<Result[]>('/results');
  assert.equal(new Set(body.map(({ name }) => name)).size, 40);
});

test('evaluates the quiz and creates a certificate', async t => {
  const server = await startServer(t);
  const { admin } = await signIn(server);
  const id = await publish(admin);

  const failed = await (await submit(server, id, { answers: { q1: 1, q2: 1 } })).json() as SubmitResponse;
  assert.deepEqual(failed, {
    score: 1, totalQuestions: 2, percentage: 50, passed: false, correct: { q1: true, q2: false }, certificateUrl: null
  });
  const passed = await (await submit(server, id, { name: 'Şükrü Łukasz Müller' })).json() as SubmitResponse;
  assert.equal(passed.passed, true);
  const certificate = await server.request(passed.certificateUrl!);
  assert.equal(certificate.headers.get('content-type'), 'application/pdf');
  assert.equal((await certificate.text()).slice(0, 5), '%PDF-');
  assert.equal((await server.request('/api/certificates/falsch')).status, 404);

  for (const [more, status] of [
    [{ name: ' ' }, 400], [{ email: 'a@b' }, 400], [{ email: 'a@b.de, c@d.de' }, 400], [{ confirmed: false }, 400],
    [{ answers: null }, 400], [{ quizVersion: 'alt' }, 409]
  ] as const) {
    assert.equal((await submit(server, id, more)).status, status, JSON.stringify(more));
  }
});

test('webinars without questions are passed by confirming', async t => {
  const server = await startServer(t);
  const { admin } = await signIn(server);
  const id = await publish(admin, { ...DOCUMENT, questions: [] });
  assert.equal((await (await submit(server, id, { answers: {} })).json() as SubmitResponse).passed, true);
});

test('personal invitations decide who takes part', async t => {
  const server = await startServer(t);
  const { admin } = await signIn(server);
  const id = await publish(admin);
  const people = [{ name: 'Alex', email: 'alex@example.org' }, { name: 'Alex', email: 'ALEX@example.org' }];
  assert.deepEqual((await admin(`/webinars/${id}/invitations`, { body: { people } })).body, { created: 1, skipped: 1 });
  await admin(`/webinars/${id}`, { method: 'PATCH', body: { inviteOnly: true } });

  assert.deepEqual(await (await server.request('/api/webinars')).json(), []);
  assert.equal((await server.request(`/api/webinars/${id}`)).status, 403);
  assert.equal((await server.request(`/api/webinars/${id}?einladung=falsch`)).status, 403);

  const [invitation] = (await admin(`/webinars/${id}/invitations`)).body;
  const query = new URL(invitation.url).search;
  assert.equal((await submit(server, id, { name: 'Andere Person', email: 'x@example.org' }, query)).status, 201);
  assert.equal((await admin<Result[]>('/results')).body[0].name, 'Alex');
  assert.equal((await admin(`/webinars/${id}/invitations`)).body[0].passed, true);
  // Mails are not configured
  assert.equal((await admin(`/webinars/${id}/invitations/send`, { body: { ids: [invitation.id] } })).status, 422);
});

test('only pictures are public', async t => {
  const server = await startServer(t);
  for (const name of ['kurs.pptx', 'kurs.pdf', 'ton.mp3', 'bild.png']) {
    await fs.writeFile(path.join(server.UPLOADS_DIR, name), 'x');
  }
  assert.equal((await server.request('/uploads/bild.png')).status, 200);
  for (const pathname of ['/uploads/kurs.pptx', '/uploads/kurs.pd%66', '/uploads/ton.mp3', '/node_modules/express/package.json', '/uploads/..%2Fdata%2Fwebinar.db']) {
    assert.equal((await server.request(pathname)).status, 404, pathname);
  }
  assert.equal((await server.request('/webinar/?id=w1')).headers.get('location'), '/w/w1');
});

test('imports a PDF and survives a restart while doing so', async t => {
  const server = await startServer(t);
  const { admin } = await signIn(server);
  const { body: { id } } = await admin('/webinars', { body: { title: 'Import' } });
  const send = (name: string, content: string) => {
    const form = new FormData();
    form.append('file', new Blob([content]), name);
    return admin(`/webinars/${id}/import`, { body: form });
  };
  assert.equal((await send('übung.exe', 'x')).status, 400);
  const started = await send('Übung Löschzug.pdf', createPdf([['Erste Seite', 'Der Satz geht', 'weiter.'], ['Zweite Seite']]));
  assert.equal(started.status, 202);
  await server.stop();

  const second = await startServer(t, { rootDir: server.root });
  const { token } = await (await login(second)).json() as { token: string };
  const webinar = await waitFor(async () => {
    const body = await (await second.request(`/api/admin/webinars/${id}`, { token })).json() as any;
    return ['done', 'failed'].includes(body.importJob.status) && body;
  });
  assert.equal(webinar.importJob.status, 'done', webinar.importJob.message + second.logs());
  assert.equal(webinar.sourceFile, 'Übung Löschzug.pdf');
  assert.deepEqual(webinar.draft.slides.map((s: any) => [s.title, s.note, s.noteSource]), [
    ['Erste Seite', 'Erste Seite\nDer Satz geht weiter.', 'slide'], ['Zweite Seite', 'Zweite Seite', 'slide']
  ]);
  assert.equal((await second.request(webinar.draft.slides[0].image)).status, 200);
  assert.deepEqual(await fs.readdir(path.join(second.UPLOADS_DIR, '.import')), []);
});

test('reports a broken presentation and keeps the slides', async t => {
  const server = await startServer(t);
  const { admin } = await signIn(server);
  const id = await publish(admin);
  const form = new FormData();
  form.append('file', new Blob(['kaputt']), 'kaputt.pptx');
  await admin(`/webinars/${id}/import`, { body: form });
  const webinar = await waitFor(async () => {
    const { body } = await admin(`/webinars/${id}`);
    return body.importJob.status === 'failed' && body;
  });
  assert.match(webinar.importJob.message, /konnte nicht gelesen werden/);
  assert.equal(webinar.draft.slides.length, 2);
});

test('serves narration, subtitles and own recordings', async t => {
  const tts = await startFakeService(t, url => (url === '/synthesize'
    ? { type: 'audio/mpeg', body: 'MP3', headers: { 'X-Audio-Id': 'abc' } }
    : { type: 'application/json', body: url === '/cues' ? '{"cues":[{"text":"Text a","start":0,"end":1}]}' : '{"status":"ok"}' }));
  const server = await startServer(t, { env: { TTS_SERVICE_URL: tts.url } });
  const { admin } = await signIn(server);
  await admin('/settings', { method: 'PATCH', body: { dictionary: { ' TLF ': 'Tanker', leer: '' } } });
  const draft = { ...DOCUMENT, slides: [...DOCUMENT.slides] };
  const { body: { id } } = await admin('/webinars', { body: {} });
  const form = new FormData();
  form.append('file', new Blob(['AUFNAHME']), 'ton.mp3');
  const { url } = (await admin(`/webinars/${id}/recordings`, { body: form })).body;
  draft.slides.push(slide('c', { recording: url }));
  await admin(`/webinars/${id}`, { method: 'PUT', body: { version: 1, draft } });
  await admin(`/webinars/${id}/publish`, { body: { version: 2 } });

  const audio = await server.request(`/api/webinars/${id}/slides/a/audio`);
  assert.equal(audio.headers.get('x-audio-id'), 'abc');
  assert.equal(await audio.text(), 'MP3');
  const cues = await server.request(`/api/webinars/${id}/slides/a/cues?audio=abc`);
  assert.deepEqual(await cues.json(), [{ text: 'Text a', start: 0, end: 1 }]);
  assert.equal((await server.request(`/api/webinars/${id}/slides/b/audio`)).status, 204);
  assert.equal(await (await server.request(`/api/webinars/${id}/slides/c/audio`)).text(), 'AUFNAHME');
  assert.equal((await server.request(`/api/webinars/${id}/slides/x/audio`)).status, 404);

  // Only texts without recording are prepared, the dictionary is passed on
  const prepared = tts.requests.find(([pathname]) => pathname === '/pregenerate')!;
  assert.deepEqual(prepared[1], { texts: ['Text a'], dictionary: { TLF: 'Tanker' } });
});

/** Minimal mail server that records the messages */
async function startMailServer(t: import('node:test').TestContext) {
  const mails: string[] = [];
  const server = net.createServer(socket => {
    let data = '';
    let receiving = false;
    socket.write('220 test\r\n');
    socket.on('data', chunk => {
      data += chunk;
      if (receiving) {
        if (!data.endsWith('\r\n.\r\n')) return;
        mails.push(data);
        receiving = false;
        socket.write('250 ok\r\n');
      } else if (/^DATA/i.test(data)) {
        receiving = true;
        socket.write('354 go\r\n');
      } else {
        socket.write(/^QUIT/i.test(data) ? '221 bye\r\n' : '250 ok\r\n');
      }
      data = '';
    });
    socket.on('error', () => {});
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { port: (server.address() as net.AddressInfo).port, mails };
}

test('sends results with certificate by mail', async t => {
  const { port, mails } = await startMailServer(t);
  const server = await startServer(t);
  const { admin } = await signIn(server);
  const settings = await admin('/settings', {
    method: 'PATCH', body: { smtp: { host: '127.0.0.1', port, from: 'wehr@example.org', recipient: 'leitung@example.org', password: 'geheim' } }
  });
  assert.equal(JSON.stringify(settings.body).includes('geheim'), false);
  const id = await publish(admin);
  await submit(server, id, { name: '<b>Kim</b>' });
  await waitFor(async () => mails.length === 2);
  const participant = mails.find(mail => /^To: kim@example.org/m.test(mail))!;
  assert.match(participant, /Teilnahmebescheinigung\.pdf/);
  assert.ok(mails.some(mail => /^To: leitung@example.org/m.test(mail)));
  assert.equal(mails.some(mail => mail.includes('<b>Kim')), false);
});

test('takes over the data of version 1.x completely', async t => {
  const picture = (src: string) => ({ type: 'doc', content: [{ type: 'image', attrs: { src, class: 'img-full' } }] });
  const bcryptHash = '$2b$10$C6UzMDM.H6dfI/f/IKcEeO7ZBnYwPqzqIs8dK3eR6HJkGrjW1Zt1W';
  const files = {
    'webinars.json': { webinars: [
      {
        id: '1700000000000', title: 'Alt', pptxFile: 'alt.pptx', createdAt: '2026-01-01T00:00:00.000Z',
        slides: [
          { title: 'Bild', content: picture('/uploads/1700000000000/slide-001.png'), speakerNote: 'Sprechtext' },
          { title: 'Text', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Inhalt' }] }] }) },
          { title: 'Leer', content: '', speakerNote: '' }
        ],
        questions: [{ question: 'F?', answers: ['a', 'b', 'c', 'd'], correctAnswer: 2 }]
      },
      { id: '1700000000001', title: 'Aus', isActive: false, slides: [] }
    ] },
    'results.json': { results: [1, 2].map(number => ({
      id: '5', webinarId: '1700000000000', webinarTitle: 'Alt', participantName: `P${number}`, participantEmail: 'p@example.org',
      score: 1, totalQuestions: 1, percentage: 100, passed: true, answers: [2], confirmed: true, completedAt: '2026-02-01T00:00:00.000Z'
    })) },
    'settings.json': { headerTitle: 'Feuerwehr Test', logoPath: '/assets/logo.png' },
    'smtp.json': { host: 'mail.example.org', port: 465, username: 'u', password: 'p', from: '' },
    'users.json': { admin: { username: 'admin', passwordHash: bcryptHash } }
  };
  const server = await startServer(t, { files });
  assert.match(server.logs(), /2 Webinare, 2 Ergebnisse/);
  assert.deepEqual(await (await server.request('/api/auth/status')).json(), { setupRequired: false });
  assert.deepEqual(await (await server.request('/api/settings')).json(), { headerTitle: 'Feuerwehr Test', logoPath: '/assets/logo.png' });

  const webinar = await (await server.request('/api/webinars/1700000000000')).json() as PublicWebinar;
  assert.deepEqual(webinar.slides.map(({ title, image, html, note }) => [title, image, html, note]), [
    ['Bild', '/uploads/1700000000000/slide-001.png', null, 'Sprechtext'],
    ['Text', null, '<p>Inhalt</p>', ''],
    ['Leer', null, '', '']
  ]);
  assert.equal(webinar.questions[0].answers.length, 4);
  assert.equal((await server.request('/api/webinars/1700000000001')).status, 404);
  const original = JSON.parse(await fs.readFile(path.join(server.DATA_DIR, 'webinars.json'), 'utf-8'));
  assert.deepEqual(original, files['webinars.json']);

  // The second start must not import again
  await server.stop();
  const second = await startServer(t, { rootDir: server.root });
  assert.doesNotMatch(second.logs(), /übernommen/);
});
