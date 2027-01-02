import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DOCUMENT } from './helpers.ts';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-webinar-test-'));
const { closeDatabase, writeSetting } = await import('../backend/db.ts');
const { deleteExpiredResults, listResults, saveResult } = await import('../backend/results.ts');

test('deletes results only after the configured time', t => {
  t.after(() => {
    closeDatabase();
    fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true });
  });
  saveResult('w', DOCUMENT as never, { name: 'Kim', email: 'k@example.org', answers: {}, invitationId: null });
  const inMonths = (months: number) => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setMonth(date.getMonth() + months);
    return date;
  };
  assert.equal(deleteExpiredResults(inMonths(500)), 0);
  writeSetting('retentionMonths', 12);
  assert.equal(deleteExpiredResults(inMonths(11)), 0);
  assert.equal(listResults().length, 1);
  assert.equal(deleteExpiredResults(inMonths(12)), 1);
});
