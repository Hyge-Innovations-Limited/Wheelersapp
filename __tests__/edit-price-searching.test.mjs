/**
 * Finding drivers (30 Nov 2026): the price can be edited whatever the search says, and the panel pulls down to the map.
 *
 *   node --test __tests__/edit-price-searching.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = join(mkdtempSync(join(tmpdir(), 'wheelers-finding-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(root, 'lib/finding-sheet.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`], { cwd: root, stdio: 'pipe' });
const { findingSheetTop } = createRequire(import.meta.url)(out);
const matching = readFileSync(join(root, 'app/matching.tsx'), 'utf8');
const card = matching.slice(matching.indexOf('<FindingSheet'), matching.indexOf('</FindingSheet>'));

test('Edit price is on the offer card, tied only to a search that is on, never to what the search says', () => {
  const edit = card.slice(0, card.indexOf('accessibilityLabel="Edit price"'));
  assert.match(edit.slice(-120), /\{canReprice \? \(/);
  assert.match(matching, /const canReprice = status === "bidding";/);
  assert.match(card, /disabled=\{!canReprice\}[\s\S]{0,80}onPress=\{\(\) => openChangePrice\(\)\}/, 'the figure itself too');
});

test('the raise buttons, Other and Cancel search are still there, under the same rules', () => {
  assert.match(card, /canReprice && situation\?\.kind !== "none_near"/);
  for (const words of ['title="+ ₦200"', 'title="+ ₦500"', 'title="Other"', 'title="Cancel search"', 'title="Try again"', 'Waiting for the first offer']) assert.ok(card.includes(words), words);
});

test('typing a figure on Change your price: the box takes it', () => {
  assert.match(matching, /onTypedAmount=\{setTypedDraftNgn\}/);
  assert.match(readFileSync(join(root, 'components/rider/price-card.tsx'), 'utf8'), /<TextInput/);
});

test('the panel starts under the map; higher on a short phone or with large text, never over the back button', () => {
  assert.equal(findingSheetTop({ height: 844, mapHeight: 329, peekHeight: 260, topInset: 47 }), 305, 'as it was: 24 over the map');
  assert.equal(findingSheetTop({ height: 844, mapHeight: 329, peekHeight: 0, topInset: 47 }), 305, 'before it is measured');
  assert.equal(findingSheetTop({ height: 560, mapHeight: 218, peekHeight: 270, topInset: 20 }), 120);
  assert.equal(findingSheetTop({ height: 560, mapHeight: 218, peekHeight: 500, topInset: 20 }), 92);
});
