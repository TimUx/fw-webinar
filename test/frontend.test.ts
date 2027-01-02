import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCsv } from '../frontend/src/admin/csv.ts';
import { parsePeople } from '../frontend/src/admin/people.ts';

test('reads people in all common notations', () => {
  const expected = { name: 'Kim von Beispiel', email: 'kim@example.org' };
  for (const line of [
    'Kim von Beispiel; kim@example.org', 'Kim von Beispiel, kim@example.org', 'Kim von Beispiel <kim@example.org>',
    'Kim von Beispiel\tkim@example.org', 'kim@example.org;Kim von Beispiel', 'Kim\tvon Beispiel\tkim@example.org\t'
  ]) assert.deepEqual(parsePeople(`\n${line}\r\n`), [expected], line);
  assert.deepEqual(parsePeople('Ohne Adresse'), [{ name: 'Ohne Adresse', email: '' }]);
});

test('results cannot inject formulas into spreadsheets', () => {
  const csv = createCsv([{
    id: '1', webinarId: 'w', webinarTitle: 'A "B"; C', name: '=HYPERLINK("x")', email: 'k@example.org', score: 1,
    totalQuestions: 2, percentage: 50, passed: false, confirmed: true, completedAt: '2027-01-02T10:00:00.000Z', certificateUrl: null
  }]);
  const [header, row] = csv.slice(1).split('\r\n');
  assert.equal(header.split(';').length, 8);
  assert.ok(row.startsWith('"A ""B""; C";"\'=HYPERLINK(""x"")";"k@example.org";"1";"2";"50";"nein";'));
});
