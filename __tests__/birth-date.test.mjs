/**
 * The date of birth picker (21 Dec 2026): day, month and year columns give the same DD/MM/YYYY the typed field
 * gave, never a day that does not exist, and only years for someone 18 or older.
 *
 *   node --test __tests__/birth-date.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-birth-'));
const build = (file) => {
  const out = join(dir, `${file.replace(/\W/g, '_')}.cjs`);
  execFileSync('npx', ['esbuild', join(projectRoot, file), '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
  return createRequire(import.meta.url)(out);
};
const b = build('lib/birth-date.ts');
const rules = build('lib/crypto-kyc-rules.ts');

test('days in a month: 30s, 31s, February in leap years and not, and 29 while no year is chosen', () => {
  assert.equal(b.daysIn(1, 1994), 31);
  assert.equal(b.daysIn(4, 1994), 30);
  assert.equal(b.daysIn(2, 1994), 28);
  assert.equal(b.daysIn(2, 1996), 29);
  assert.equal(b.daysIn(2, 1900), 28);
  assert.equal(b.daysIn(2, 2000), 29);
  assert.equal(b.daysIn(2, null), 29);
});

test('a day that no longer fits comes down: 31 then April is 30; 29 Feb then 1995 is 28 Feb', () => {
  assert.deepEqual(b.fitDay({ day: 31, month: 4, year: 1990 }), { day: 30, month: 4, year: 1990 });
  assert.deepEqual(b.fitDay({ day: 29, month: 2, year: 1995 }), { day: 28, month: 2, year: 1995 });
  assert.deepEqual(b.fitDay({ day: 29, month: 2, year: 1996 }), { day: 29, month: 2, year: 1996 });
  assert.deepEqual(b.fitDay({ day: 31, month: null, year: null }), { day: 31, month: null, year: null });
});

test('the value is DD/MM/YYYY as before, empty until all three are chosen, and reads back the same', () => {
  assert.equal(b.dobOf({ day: 2, month: 3, year: 1994 }), '02/03/1994');
  assert.equal(b.dobOf({ day: 2, month: null, year: 1994 }), '');
  assert.deepEqual(b.partsOf('02/03/1994'), { day: 2, month: 3, year: 1994 });
  assert.deepEqual(b.partsOf(''), { day: null, month: null, year: null });
  assert.equal(b.dobWords('02/03/1994'), '2 Mar 1994');
  assert.equal(b.dobWords(''), '');
});

test('years: newest is 18 years ago, 101 of them, newest first; every picked date passes the details check', () => {
  const now = new Date(2026, 11, 21);
  const years = b.birthYears(now);
  assert.equal(years[0], 2008);
  assert.equal(years.length, 101);
  assert.equal(years.at(-1), 1908);
  // Every day of every month in the oldest and the newest years is a real date for the server's check.
  for (const year of [years[0], years.at(-1), 1996]) {
    for (let month = 1; month <= 12; month += 1) {
      for (let day = 1; day <= b.daysIn(month, year); day += 1) {
        const dob = b.dobOf({ day, month, year });
        assert.ok(rules.ageOn(dob, now) !== null, dob);
      }
    }
  }
  // 1 Jan 2008 is 18; 31 Dec 2008 is not 18 yet: the details check still says so.
  assert.equal(rules.checkDetails({ legalName: 'Ada Obi', dob: '31/12/2008', address: '12 Herbert Macaulay Way, Yaba', state: 'Lagos' }, now).dob, 'You must be 18 or older.');
});

test('the verify screen uses the picker: no typed date, no native date picker (an update reaches older builds)', () => {
  const screen = readFileSync(join(projectRoot, 'app/crypto-verify.tsx'), 'utf8');
  assert.match(screen, /<BirthDateField /);
  assert.doesNotMatch(screen, /maskDay|placeholder="DD\/MM\/YYYY"/);
  const field = readFileSync(join(projectRoot, 'components/birth-date-field.tsx'), 'utf8');
  assert.doesNotMatch(field, /datetimepicker/i);
});
