/**
 * Solana swaps straight from Jupiter (19 Dec 2026): the phone asks Jupiter,
 * checks the swap and signs it. Checked against two real Jupiter swaps built
 * for a throwaway key and never sent (jupiter-swaps.fixtures.json; the
 * server's tests use the same two).
 *
 *   node --test __tests__/own-wallet-jupiter.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-jupiter-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, ['jupiter', 'solana', 'encode'].map((m) => `export * from ${JSON.stringify(join(projectRoot, 'lib/own-wallet', m))};`).join('\n'));
const outFile = join(dir, 'out.cjs');
execFileSync('npx', ['esbuild', entry, '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const require = createRequire(import.meta.url);
const J = require(outFile);
const { ed25519 } = require('@noble/curves/ed25519');
const F = require('./jupiter-swaps.fixtures.json');
const secret = createHash('sha256').update('wheelers jupiter fixture').digest();
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const bytes = (s) => Buffer.from(s.tx, 'base64');

/** Where the Jupiter instruction and its accounts sit (to change one byte). */
function jupiterAt(b) {
  let at = 65;
  const sv = () => { let v = 0; for (let s = 0; ; s += 7) { const x = b[at++]; v |= (x & 0x7f) << s; if (!(x & 0x80)) return v; } };
  at += b[at] & 0x80 ? 4 : 3;
  const n = sv();
  const keys = Array.from({ length: n }, (_, i) => J.base58(b.subarray(at + i * 32, at + i * 32 + 32)));
  at += n * 32 + 32;
  const ixs = Array.from({ length: sv() }, () => { const p = b[at++]; const na = sv(); const accountsAt = at; at += na; const len = sv(); const dataAt = at; at += len; return { program: keys[p], accountsAt, dataAt, len }; });
  return { keys, ixs, jup: ixs.find((i) => i.program === J.JUPITER) };
}

test('token accounts: the same addresses the network works out', () => {
  assert.equal(J.tokenAccountOf('DBndnfays8dAArRfmCVFcDJpoEnEnMQASXL5akAjhng6', USDC), '8SSDADMsjYsyRgAqPhqFVFPgMJFQJpVU6LiC9BuEQqXs');
  assert.equal(J.tokenAccountOf('DBndnfays8dAArRfmCVFcDJpoEnEnMQASXL5akAjhng6', J.WSOL), '6kWqLWsuEsPiPmmcWqjaM2Bas5hyU15X5E7zYQkBgc1Q');
  assert.equal(J.usdcAccountOf('DBndnfays8dAArRfmCVFcDJpoEnEnMQASXL5akAjhng6', 'main'), '8SSDADMsjYsyRgAqPhqFVFPgMJFQJpVU6LiC9BuEQqXs');
});

test('a real Jupiter swap reads back as what it swaps and the least it gets; for another wallet it is refused', () => {
  assert.equal(J.base58(ed25519.getPublicKey(secret)), F.owner);
  for (const s of F.swaps) {
    const r = J.readJupiterSwap(bytes(s), F.owner, USDC);
    assert.ok(r, s.from);
    assert.equal(r.from, s.from);
    assert.equal(r.inUnits, BigInt(s.inUnits));
    assert.equal(r.quotedOutUnits, BigInt(s.outAmount));
    assert.ok(BigInt(s.otherAmountThreshold) - r.minOutUnits <= 1n && r.minOutUnits <= BigInt(s.otherAmountThreshold));
    assert.ok(r.priorityLamports <= J.SOLANA_MAX_PRIORITY_LAMPORTS);
    assert.equal(J.readJupiterSwap(bytes(s), 'DBndnfays8dAArRfmCVFcDJpoEnEnMQASXL5akAjhng6', USDC), null);
  }
});

test('a changed swap is refused: platform fee, more slippage, coins sent elsewhere, priority over the cap', () => {
  for (const s of F.swaps) {
    const base = bytes(s);
    const { keys, ixs, jup } = jupiterAt(base);
    const riders = [F.owner, J.tokenAccountOf(F.owner, USDC), J.tokenAccountOf(F.owner, J.WSOL)];
    const elsewhere = keys.findIndex((k) => !riders.includes(k) && !ixs.some((i) => i.program === k));
    const dest = Buffer.from(base.subarray(jup.dataAt, jup.dataAt + 8)).toString('hex') === 'e517cb977ae3ad2a' ? 3 : 6;
    const price = ixs.find((i) => i.program === 'ComputeBudget111111111111111111111111111111' && base[i.dataAt] === 3);
    const edit = (fn) => { const b = Buffer.from(base); fn(b); return J.readJupiterSwap(b, F.owner, USDC); };
    assert.equal(edit((b) => { b[jup.dataAt + jup.len - 1] = 50; }), null);
    assert.equal(edit((b) => { b.writeUInt16LE(100, jup.dataAt + jup.len - 3); }), null);
    assert.equal(edit((b) => { b[jup.accountsAt + dest] = elsewhere; }), null);
    assert.equal(edit((b) => { b.writeBigUInt64LE(10_000_000n, price.dataAt + 1); }), null);
  }
});

function fakeJupiter(swap, over = {}) {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, init });
    if (over.drop) throw new TypeError('Network request failed');
    if (String(url).includes('/quote')) {
      if (over.quoteStatus) return new Response('{"error":"no route"}', { status: over.quoteStatus });
      const W = 'So11111111111111111111111111111111111111112';
      return new Response(JSON.stringify({ inputMint: swap.from === 'SOL' ? W : USDC, outputMint: swap.from === 'SOL' ? USDC : W, inAmount: over.inAmount ?? swap.inUnits, outAmount: swap.outAmount, otherAmountThreshold: swap.otherAmountThreshold }), { status: 200 });
    }
    return new Response(JSON.stringify({ swapTransaction: over.tx ?? swap.tx }), { status: 200 });
  };
  return { seen, fetchFn };
}

test('the phone asks Jupiter itself and shows the least it gets from the swap, not from Jupiter\'s words', async () => {
  const [sol, usd] = F.swaps;
  const { seen, fetchFn } = fakeJupiter(sol);
  const q = await J.jupiterQuote(F.owner, 'SOL', 10_000_000n, fetchFn);
  assert.equal(seen[0].url.startsWith('https://lite-api.jup.ag/swap/v1/quote?'), true);
  assert.match(seen[0].url, /slippageBps=50&/);
  const body = JSON.parse(seen[1].init.body);
  assert.equal(body.userPublicKey, F.owner);
  assert.equal(body.prioritizationFeeLamports.priorityLevelWithMaxLamports.maxLamports, 200000);
  const r = J.readJupiterSwap(bytes(sol), F.owner, USDC);
  assert.deepEqual(q, { chain: 'solana', from: 'SOL', to: 'USDC', inUnits: '10000000', outUnits: sol.outAmount, minOutUnits: r.minOutUnits.toString(), feeUnits: (5000n + r.priorityLamports).toString(), build: { tx: sol.tx } });

  // Signed on this phone: only the swap that was checked, then a real signature by this wallet.
  const tx = J.checkBeforeSigning(q, F.owner);
  const { tx: signed } = J.signPrepared(tx, F.owner, secret);
  const sb = Buffer.from(signed, 'base64');
  assert.ok(ed25519.verify(sb.subarray(1, 65), sb.subarray(65), ed25519.getPublicKey(secret)));
  assert.throws(() => J.checkBeforeSigning({ ...q, minOutUnits: '1' }, F.owner), /not one to sign/);
  assert.throws(() => J.checkBeforeSigning({ ...q, build: { tx: usd.tx } }, F.owner), /not one to sign/);
});

test('Jupiter answers we do not sign: another amount, another wallet\'s swap, no route, no network', async () => {
  const [sol, usd] = F.swaps;
  await assert.rejects(J.jupiterQuote(F.owner, 'SOL', 10_000_000n, fakeJupiter(sol, { inAmount: '1' }).fetchFn), /No one is swapping/);
  await assert.rejects(J.jupiterQuote(F.owner, 'SOL', 10_000_000n, fakeJupiter(sol, { tx: usd.tx }).fetchFn), /not one to sign/);
  await assert.rejects(J.jupiterQuote('DBndnfays8dAArRfmCVFcDJpoEnEnMQASXL5akAjhng6', 'SOL', 10_000_000n, fakeJupiter(sol).fetchFn), /not one to sign/);
  await assert.rejects(J.jupiterQuote(F.owner, 'SOL', 10_000_000n, fakeJupiter(sol, { tx: '%%%' }).fetchFn), /not one to sign/);
  await assert.rejects(J.jupiterQuote(F.owner, 'SOL', 10_000_000n, fakeJupiter(sol, { quoteStatus: 400 }).fetchFn), /No one is swapping/);
  await assert.rejects(J.jupiterQuote(F.owner, 'SOL', 10_000_000n, fakeJupiter(sol, { quoteStatus: 500 }).fetchFn), /Could not get a price/);
  await assert.rejects(J.jupiterQuote(F.owner, 'SOL', 10_000_000n, fakeJupiter(sol, { drop: true }).fetchFn), /Could not get a price/);
});

/* Jupiter's newer standard swaps (route_v2, shared_accounts_route_v2, from its IDL): the real swaps above, rebuilt with
   their Jupiter instruction in the v2 layout (same route, same accounts), so every rule is tried on them too. */
function rebuild(bytes, change) {
  let at = 1 + 64;
  const sv = () => { let v = 0; for (let s = 0; ; s += 7) { const b = bytes[at++]; v |= (b & 0x7f) << s; if (!(b & 0x80)) return v; } };
  const enc = (n) => { const o = []; for (;;) { const b = n & 0x7f; n >>= 7; if (n) o.push(b | 0x80); else { o.push(b); return Buffer.from(o); } } };
  const start = at;
  at += bytes[at] & 0x80 ? 4 : 3;
  const keyCount = sv();
  at += keyCount * 32 + 32;
  const head = bytes.subarray(start, at);
  const ixs = Array.from({ length: sv() }, () => { const p = bytes[at++]; const n = sv(); const a = [...bytes.subarray(at, at + n)]; at += n; const l = sv(); const d = Buffer.from(bytes.subarray(at, at + l)); at += l; return { p, a, d }; });
  const tail = bytes.subarray(at);
  const keys = Array.from({ length: keyCount }, (_, i) => J.base58(bytes.subarray(start + (bytes[start] & 0x80 ? 4 : 3) + 1 + i * 32, start + (bytes[start] & 0x80 ? 4 : 3) + 33 + i * 32)));
  change(ixs, keys);
  const body = Buffer.concat([head, enc(ixs.length), ...ixs.map((x) => Buffer.concat([Buffer.of(x.p), enc(x.a.length), Buffer.from(x.a), enc(x.d.length), x.d]))]);
  return Buffer.concat([Buffer.of(1), Buffer.alloc(64), body, tail]);
}
const u64b = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const u16b = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
/** One real swap's Jupiter instruction rewritten as route_v2 (from `route`) or shared_accounts_route_v2 (from `shared_accounts_route`). */
function asV2(s, edit = {}) {
  return rebuild(bytes(s), (ixs, keys) => {
    const j = ixs.find((x) => keys[x.p] === J.JUPITER);
    const disc = j.d.subarray(0, 8).toString('hex');
    const t = j.d.length - 19;
    const inUnits = j.d.readBigUInt64LE(t);
    const quoted = j.d.readBigUInt64LE(t + 8);
    const amounts = Buffer.concat([u64b(edit.in ?? inUnits), u64b(quoted), u16b(edit.slippage ?? 50), u16b(edit.fee ?? 0), u16b(0)]);
    if (disc === 'e517cb977ae3ad2a') {
      // route: [token, user, src, dst, destTA?, dstMint, fee?, event, program, ...] → route_v2: [user, src, dst, srcMint, dstMint, srcTP, dstTP, destTA?, event, program, ...]
      const [tp, user, src, dst, destTa, dstMint, , ev, prog, ...rest] = j.a;
      j.a = [user, src, edit.destination ?? dst, dstMint, dstMint, edit.tokenProgram ?? tp, tp, edit.destTa ?? destTa, ev, prog, ...rest];
      j.d = Buffer.concat([Buffer.from(edit.disc ?? 'bb64facc31c4af14', 'hex'), amounts, j.d.subarray(8, t)]);
    } else {
      // shared: [token, auth, user, src, pSrc, pDst, dst, srcMint, dstMint, fee?, t22?, event, program, ...] → v2: [auth, user, src, pSrc, pDst, dst, srcMint, dstMint, srcTP, dstTP, event, program, ...]
      const [tp, auth, user, src, pSrc, pDst, dst, srcMint, dstMint, , , ev, prog, ...rest] = j.a;
      j.a = [auth, user, src, pSrc, pDst, edit.destination ?? dst, srcMint, dstMint, edit.tokenProgram ?? tp, tp, ev, prog, ...rest];
      j.d = Buffer.concat([Buffer.from(edit.disc ?? 'd19853937cfed8e9', 'hex'), j.d.subarray(8, 9), amounts, j.d.subarray(9, t)]);
    }
  });
}

test("Jupiter's newer standard swaps (route_v2, shared_accounts_route_v2) are read and checked the same way", () => {
  for (const s of F.swaps) {
    const r = J.readJupiterSwap(asV2(s), F.owner, USDC);
    assert.ok(r, `${s.from} as v2`);
    assert.equal(r.from, s.from);
    assert.equal(r.inUnits, BigInt(s.inUnits));
    assert.equal(r.minOutUnits, (BigInt(s.outAmount) * 9950n) / 10000n);
    const no = (edit, why) => assert.equal(J.readJupiterSwap(asV2(s, edit), F.owner, USDC), null, why);
    no({ fee: 1 }, 'a platform fee');
    no({ slippage: 100 }, 'more slippage');
    const { keys, ixs } = jupiterAt(bytes(s));
    no({ tokenProgram: keys.indexOf('11111111111111111111111111111111') }, 'another token program');
    no({ disc: '9d8ab85215f4f324' }, 'exact out');
    no({ disc: '96564774a75d0e68' }, 'token ledger');
    const riders = [F.owner, J.tokenAccountOf(F.owner, USDC), J.tokenAccountOf(F.owner, J.WSOL)];
    const elsewhere = keys.findIndex((k) => !riders.includes(k) && !ixs.some((i) => i.program === k));
    no({ destination: elsewhere }, 'coins sent elsewhere');
  }
});
