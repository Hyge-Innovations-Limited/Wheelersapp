/**
 * Events in Lagos: the server's list read line by line, what a card shows,
 * and what Book a ride puts in the To field.
 *
 *   node --test __tests__/events.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = join(here, '..');
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-events-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/events.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const {
  readEvents, upcoming, eventDay, eventTime, eventWhere, eventPrice, rideDestination, hasBothKinds, ofKind, eventsLine, posters, httpsUrl,
} = createRequire(import.meta.url)(outFile);

const captain = {
  id: 'the-captain-bnxn', kind: 'party', name: 'The Captain BNXN', act: 'BNXN', date: '2026-12-19', time: '17:00',
  venue: 'The Lekki Coliseum', area: 'Lekki Phase 1', price: 'From ₦35,000', soldOut: false,
  image: 'https://cdn.nairabox.com/posters/captain.jpg', ticketUrl: 'https://www.nairabox.com/events/the-captain-bnxn',
};
const headstart = {
  id: 'the-headstart-2027', kind: 'conference', name: 'The Headstart 2027', date: '2026-12-12', time: '10:00',
  venue: 'The Green Arena', area: 'Gbagada', price: 'Free', soldOut: false, ticketUrl: 'https://tix.africa/headstart',
};
/** 5 Dec 2026, noon in Lagos. */
const NOW = Date.parse('2026-12-05T11:00:00Z');

test('the list is read line by line: a line that is not as expected is left out, the rest stay', () => {
  const events = readEvents({
    events: [], off: [],
    all: [
      captain,
      headstart,
      { ...captain, id: 'no-link', ticketUrl: 'http://www.nairabox.com/events/x' },
      { ...captain, id: 'script', ticketUrl: 'javascript:alert(1)' },
      { ...captain, id: 'bad-day', date: '19 Dec' },
      { ...captain, id: 'bad-kind', kind: 'rave' },
      { ...captain, id: 'no-venue', venue: '  ' },
      { ...captain },
      null,
      'an event',
    ],
  });
  assert.deepEqual(events.map((e) => e.id), ['the-captain-bnxn', 'the-headstart-2027']);
  assert.deepEqual(events[0], captain);
  assert.equal(events[1].image, undefined);
  assert.equal(events[1].act, undefined);
});

test('a poster that is not https is dropped, the event stays; a time that is not a time is dropped too', () => {
  const [event] = readEvents({ all: [{ ...captain, image: 'http://cdn.example.com/a.jpg', time: '5pm', soldOut: 'yes' }] });
  assert.equal(event.image, undefined);
  assert.equal(event.time, undefined);
  assert.equal(event.soldOut, false);
  assert.equal(readEvents({ all: [{ ...captain, soldOut: true }] })[0].soldOut, true);
});

test('an older server sends no list of its own: nothing is shown', () => {
  assert.deepEqual(readEvents({ events: [captain], off: [] }), []);
  assert.deepEqual(readEvents(null), []);
  assert.deepEqual(readEvents('<html>'), []);
  assert.deepEqual(readEvents({ all: 'none' }), []);
});

test('only https addresses pass', () => {
  assert.equal(httpsUrl('https://www.nairabox.com/events/a'), 'https://www.nairabox.com/events/a');
  for (const bad of ['http://a.com', 'https://localhost/x', 'https://a.com/x y', 'intent://a.com', '', null, 7]) assert.equal(httpsUrl(bad), null);
});

test('an event is shown until 6 the next morning in Lagos, then leaves a kept copy', () => {
  const events = readEvents({ all: [headstart, captain] });
  assert.equal(upcoming(events, NOW).length, 2);
  assert.deepEqual(upcoming(events, Date.parse('2026-12-13T04:59:00Z')).map((e) => e.id), ['the-headstart-2027', 'the-captain-bnxn']);
  assert.deepEqual(upcoming(events, Date.parse('2026-12-13T05:00:00Z')).map((e) => e.id), ['the-captain-bnxn']);
  assert.deepEqual(upcoming(events, Date.parse('2026-12-20T05:00:00Z')), []);
});

test('what a card shows: the day, the time and place, the price', () => {
  assert.deepEqual(eventDay('2026-12-19'), { weekday: 'SAT', day: '19', month: 'DEC' });
  assert.deepEqual(eventDay('2027-01-01'), { weekday: 'FRI', day: '1', month: 'JAN' });
  assert.equal(eventTime('17:00'), '5 PM');
  assert.equal(eventTime('17:30'), '5:30 PM');
  assert.equal(eventTime('00:00'), '12 AM');
  assert.equal(eventTime('12:05'), '12:05 PM');
  assert.equal(eventTime('09:00'), '9 AM');
  assert.equal(eventWhere(captain), '5 PM · The Lekki Coliseum, Lekki Phase 1');
  assert.equal(eventWhere({ ...captain, time: undefined }), 'The Lekki Coliseum, Lekki Phase 1');
  assert.deepEqual(eventPrice('From ₦35,000'), { lead: 'From', amount: '₦35,000' });
  assert.deepEqual(eventPrice('Free'), { lead: '', amount: 'Free' });
  assert.deepEqual(eventPrice('₦5,000'), { lead: '', amount: '₦5,000' });
});

test('Book a ride: the venue and its area go in the To field', () => {
  assert.equal(rideDestination(captain), 'The Lekki Coliseum, Lekki Phase 1');
});

test('the filter is offered only when there are both parties and conferences', () => {
  const both = readEvents({ all: [headstart, captain] });
  assert.equal(hasBothKinds(both), true);
  assert.equal(hasBothKinds([captain]), false);
  assert.equal(hasBothKinds([]), false);
  assert.deepEqual(ofKind(both, 'party').map((e) => e.id), ['the-captain-bnxn']);
  assert.deepEqual(ofKind(both, 'conference').map((e) => e.id), ['the-headstart-2027']);
  assert.equal(ofKind(both, 'all').length, 2);
});

test('Ride home: "Lagos this December" while the next event is this month, and the first posters', () => {
  assert.equal(eventsLine([captain], NOW), 'Lagos this December');
  assert.equal(eventsLine([{ ...captain, date: '2027-01-02' }], NOW), 'Lagos');
  assert.equal(eventsLine([{ ...captain, date: '2027-01-02' }], Date.parse('2026-12-31T23:30:00Z')), 'Lagos this January');
  assert.equal(eventsLine([], NOW), 'Lagos');
  const four = [headstart, captain, { ...captain, id: 'b' }, { ...captain, id: 'c' }, { ...captain, id: 'd' }];
  assert.deepEqual(posters(four).map((p) => p.id), ['the-captain-bnxn', 'b', 'c']);
  assert.deepEqual(posters([headstart]), []);
});
