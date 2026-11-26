// The list of ways back as a file of the site: /do-it-pages.json.
//
// A "Do it" card on the main site names its own page as the way back, and
// the wallet takes a way back only when its table lists that page for the
// card's step (validFrom in src/lib/doit/progress.ts). The main site's
// deploy reads the list from the live wallet and holds every card it is
// about to publish against it. So the published list has to be exactly what
// the wallet does: a page too many, and the main site shows a card whose
// way back the wallet ignores; a page too few, and the main site's deploy
// stops over a card that works.
//
// Held here:
//
//   - the list is made from the table the wallet itself checks against
//     (build/do-it-pages.ts, waysBack in src/lib/doit/steps.ts), and it
//     agrees with validFrom() both ways: every listed page is taken, and
//     nothing that is not listed is;
//   - the file's text, to the letter: the shape the two repositories agreed
//     on, plain JSON in ASCII, with no byte order mark;
//   - the build ships it (vite.config.ts), keeps no second copy of it in
//     the repository, and the dist guard fails a build that lacks it or
//     holds other bytes;
//   - where a build is present, dist/do-it-pages.json is that text.
//
// The live check holds the deployed site's file to the same list
// (tools/live-check/live-check.ts, and e2e/test/live-check.test.ts).

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STEPS, isStepId, type StepId } from '@learnbitcoin/practice-contract';
import { PAGES_FILE, PAGES_VERSION, doItPages, pagesFileText, pagesList } from '../build/do-it-pages.ts';
import { applyChange, emptyProgress, fromOfSearch, parseProgress, validFrom } from '../src/lib/doit/progress.ts';
import { CHAPTERS, RABBIT_HOLES, waysBack } from '../src/lib/doit/steps.ts';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const BUILT = join(DIST, PAGES_FILE);
const GUARD = fileURLToPath(new URL('../scripts/check-dist.mjs', import.meta.url));

/** A build is here: `pnpm build` made one. */
const built = existsSync(join(DIST, 'index.html'));
const NO_BUILD = 'no build here yet (pnpm build makes one)';

/**
 * The file, to the letter, as the two repositories agreed on it. Written out here, and not made from the table:
 * a page that joins or leaves the list is a change somebody made on purpose in two places, and the main site's
 * copy of the table (DO_IT_RABBIT_HOLES in its src/lib/do-it.mjs) is a third.
 */
const AGREED = `{
  "version": 1,
  "steps": {
    "hold-some": [
      "/journey/what-bitcoin-actually-is",
      "/es/recorrido/que-es-bitcoin-en-realidad",
      "/rabbit-hole/bitcoin-faucet-2010",
      "/es/a-fondo/faucet-de-bitcoin-2010"
    ],
    "pass-it-on": [
      "/journey/how-bitcoin-works",
      "/es/recorrido/como-funciona-bitcoin"
    ],
    "no-balances": [
      "/journey/how-bitcoin-works",
      "/es/recorrido/como-funciona-bitcoin",
      "/rabbit-hole/utxos",
      "/es/a-fondo/utxos"
    ],
    "waiting-room": [
      "/journey/how-bitcoin-works",
      "/es/recorrido/como-funciona-bitcoin",
      "/rabbit-hole/mempool"
    ],
    "the-seed": [
      "/journey/be-your-own-bank",
      "/es/recorrido/se-tu-propio-banco",
      "/rabbit-hole/seed-backup-strategies"
    ],
    "prove-the-backup": [
      "/journey/be-your-own-bank",
      "/es/recorrido/se-tu-propio-banco",
      "/rabbit-hole/seed-backup-strategies"
    ]
  }
}
`;

/**
 * A byte order mark, as the character it is in a text. It is made from its number, since the character itself
 * cannot be seen where it stands in a file.
 */
const MARK = String.fromCharCode(0xfeff);

/** Every page that the list holds for any step, once. */
const listedAnywhere = (): string[] => [...new Set(STEPS.flatMap((id) => pagesList().steps[id]))];

/** Values that are no way back for any step, beside the pages that are one for some other step. */
const NEVER: unknown[] = [
  '',
  '/',
  '/journey',
  '/rabbit-hole',
  '/rabbit-holes',
  '/es/a-fondo',
  '/rabbit-hole/coin-selection',
  '/rabbit-hole/brain-wallets',
  '/es/a-fondo/mempool',
  '/es/a-fondo/seed-backup-strategies',
  '/newsletter',
  '/do-it-pages.json',
  '//evil.example',
  'https://evil.example/rabbit-hole/utxos',
  'javascript:alert(1)',
  null,
  undefined,
  7,
  ['/rabbit-hole/utxos'],
];

test('the list is made from the table: each step of the contract, in its order, with every way back the wallet has for it', () => {
  const list = pagesList();
  assert.deepEqual(Object.keys(list), ['version', 'steps']);
  assert.equal(list.version, 1);
  assert.equal(PAGES_VERSION, 1);
  assert.deepEqual(Object.keys(list.steps), [...STEPS], 'the six steps, in the contract\'s order');
  for (const id of STEPS) {
    assert.deepEqual(list.steps[id], waysBack(id), id);
    // A fresh list each time: what a caller does with one reaches no other.
    assert.notEqual(pagesList().steps[id], pagesList().steps[id]);
  }
  // Every page of the two tables is in it, under the steps whose card it holds, and nothing else is.
  const fromTables = [...CHAPTERS.flatMap((chapter) => Object.values(chapter.path)), ...RABBIT_HOLES.flatMap((hole) => Object.values(hole.path))];
  assert.deepEqual(listedAnywhere().sort(), [...new Set(fromTables)].sort());
  assert.equal(listedAnywhere().length, 12, 'six chapter pages and six pages of rabbit holes');
});

test('the list is what the wallet does, both ways: every page it holds for a step is taken as that step\'s way back, and nothing it does not hold is', () => {
  const list = pagesList();
  const candidates = [...listedAnywhere(), ...NEVER];
  for (const id of STEPS) {
    const listed = list.steps[id];
    // One way: what the list says the wallet takes, it takes. From the address, into the note, and out of the note again.
    for (const path of listed) {
      assert.equal(validFrom(id, path), path, `${id}: ${path} is listed, and the wallet does not take it`);
      assert.equal(fromOfSearch(id, `?from=${path}`), path, `${id}: ${path}`);
      const opened = applyChange(emptyProgress(), { kind: 'open', step: id, at: 1_800_000_000_000, from: path });
      assert.equal(opened.steps[id]?.from, path, `${id}: ${path}`);
      assert.equal(parseProgress(JSON.stringify(opened)).progress.steps[id]?.from, path, `${id}: ${path}`);
    }
    // The other way: what the wallet takes, the list holds. Over every page that is a way back for some step,
    // and over values that are one for none.
    for (const value of candidates) {
      const taken = validFrom(id, value) !== null;
      assert.equal(taken, typeof value === 'string' && listed.includes(value), `${id}: ${JSON.stringify(value)} is ${taken ? 'taken by the wallet, and not listed' : 'listed, and not taken by the wallet'}`);
    }
    // A listed page counts character for character, and the list holds each page in the one spelling that counts.
    for (const path of listed) {
      assert.match(path, /^(\/[a-z0-9]+(-[a-z0-9]+)*)+$/, `${id}: ${path}`);
      assert.ok(path.length <= 200 && !path.includes('//'), `${id}: ${path}`);
      for (const other of [`${path}/`, path.toUpperCase(), `${path}?x=1`]) assert.equal(validFrom(id, other), null, `${id}: ${other}`);
    }
    assert.equal(new Set(listed).size, listed.length, `${id}: no page twice`);
    assert.ok(listed.length >= 2, `${id}: the two pages of its chapter at the least`);
  }
});

test('the file\'s text, to the letter: the agreed shape, plain JSON in ASCII, two spaces deep, with no byte order mark', () => {
  const text = pagesFileText();
  assert.equal(text, AGREED);
  // Plain ASCII, so that no charset is in question, and no mark in front: a program reads it as JSON as it stands.
  assert.match(text, /^[\x20-\x7e\n]*$/);
  assert.ok(text.startsWith('{\n') && text.endsWith('}\n'));
  assert.notEqual(text.charCodeAt(0), 0xfeff);
  assert.deepEqual([...Buffer.from(text, 'utf8').subarray(0, 3)], [0x7b, 0x0a, 0x20]);
  assert.deepEqual(JSON.parse(text), pagesList());
  // The same text each time.
  assert.equal(pagesFileText(), text);

  // As the main site's deploy reads it: "steps" is an object, and each step has a list of texts.
  const value: unknown = JSON.parse(text);
  assert.ok(typeof value === 'object' && value !== null && !Array.isArray(value));
  const steps = (value as { steps?: unknown }).steps;
  assert.ok(typeof steps === 'object' && steps !== null && !Array.isArray(steps));
  for (const [id, ways] of Object.entries(steps as Record<string, unknown>)) {
    assert.ok(isStepId(id), id);
    assert.ok(Array.isArray(ways) && ways.every((way) => typeof way === 'string'), id);
  }
  // Nothing but the version, the six steps and paths is in it: nothing of a reader, a wallet or a server.
  for (const line of text.split('\n')) {
    assert.match(line, /^(\{|\}|  "version": 1,|  "steps": \{|  \}|    "[a-z-]+": \[|    \],?|      "\/[a-z0-9/-]+",?|)$/, line);
  }
  assert.equal(PAGES_FILE, 'do-it-pages.json');
});

test('the build ships the list as do-it-pages.json, made from the table at each build, and the repository keeps no second copy', () => {
  // The plugin, as the build is handed it: of the build alone, and it writes one file under that name.
  const plugin = doItPages();
  assert.equal(plugin.name, 'practice-do-it-pages');
  assert.equal(plugin.apply, 'build');
  const emitted: unknown[] = [];
  const generate = plugin.generateBundle;
  assert.equal(typeof generate, 'function');
  (generate as unknown as (this: { emitFile: (file: unknown) => void }) => void).call({ emitFile: (file) => emitted.push(file) });
  assert.deepEqual(emitted, [{ type: 'asset', fileName: 'do-it-pages.json', source: AGREED }]);

  const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
  assert.match(config, /import \{ doItPages \} from '\.\/build\/do-it-pages\.ts';/);
  assert.match(config, /plugins: \[tailwindcss\(\), svelte\(\), aboutText\(\), doItPages\(\)\],/);
  // It is made at each build and never kept: a copy in the repository would drift from the table.
  assert.equal(existsSync(new URL(`../public/${PAGES_FILE}`, import.meta.url)), false);
  const source = readFileSync(new URL('../build/do-it-pages.ts', import.meta.url), 'utf8');
  assert.match(source, /for \(const id of STEPS\) steps\[id\] = waysBack\(id\);/);
  assert.match(source, /return `\$\{JSON\.stringify\(pagesList\(\), null, 2\)\}\\n`;/);
  // The check and the list read one function: validFrom() goes through waysBack(), and through nothing else.
  const progress = readFileSync(new URL('../src/lib/doit/progress.ts', import.meta.url), 'utf8');
  assert.match(progress, /export function validFrom\(id: StepId, value: unknown\): string \| null \{\s*if \(typeof value !== 'string'\) return null;\s*for \(const path of waysBack\(id\)\) if \(value === path\) return path;\s*return null;\s*\}/);

  // The dist guard holds every build to it: the file is there, and it is the text the table gives today.
  const guard = readFileSync(GUARD, 'utf8');
  assert.match(guard, /import \{ PAGES_FILE, pagesFileText \} from '\.\.\/build\/do-it-pages\.ts';/);
  assert.match(
    guard,
    /const builtPages = join\(dist, PAGES_FILE\);\s*if \(!existsSync\(builtPages\)\) \{\s*problems\.push\(`there is no \$\{PAGES_FILE\}: [^\n]*\);\s*\} else if \(readFileSync\(builtPages, 'utf8'\) !== pagesFileText\(\)\) \{\s*problems\.push\(`\$\{PAGES_FILE\} differs from the list [^\n]*\);\s*\}/,
  );
  // The README says where the list is and what makes it.
  const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8').replace(/\s*\n\s*/g, ' ');
  assert.match(readme, /it publishes the list as `\/do-it-pages\.json`, which the build makes from that table\./);
});

test('dist/do-it-pages.json: the built file is the list, to the letter', { skip: built ? false : NO_BUILD }, () => {
  assert.ok(existsSync(BUILT), 'the build holds no do-it-pages.json');
  const shipped = readFileSync(BUILT);
  assert.equal(shipped.toString('utf8'), AGREED);
  assert.ok(shipped.equals(Buffer.from(pagesFileText(), 'utf8')));
  // No byte order mark: the first byte is the brace.
  assert.equal(shipped[0], 0x7b);
  const steps = (JSON.parse(shipped.toString('utf8')) as { steps: Record<StepId, string[]> }).steps;
  for (const id of STEPS) {
    for (const path of steps[id]) assert.equal(validFrom(id, path), path, `${id}: ${path}`);
  }
});

test('the dist guard passes the build as it is, and fails a list that was changed, emptied or left out', { skip: built ? false : NO_BUILD }, () => {
  /** Runs the guard on a folder. Gives its exit code and everything it said. */
  const guard = (folder: string): { code: number | null; said: string } => {
    const run = spawnSync(process.execPath, [GUARD, folder], { encoding: 'utf8' });
    return { code: run.status, said: `${run.stdout}${run.stderr}` };
  };
  const DIFFERS = /do-it-pages\.json differs from the list that the table of src\/lib\/doit\/steps\.ts gives/;
  const MISSING = /there is no do-it-pages\.json/;
  const copy = mkdtempSync(join(tmpdir(), 'practice-pages-'));
  const file = join(copy, PAGES_FILE);
  try {
    cpSync(DIST, copy, { recursive: true });
    const whole = guard(copy);
    assert.equal(whole.code, 0, whole.said);
    assert.match(whole.said, /^ok: .* passes the dist guard \(1 script file, 1 stylesheet, nothing inline, _headers, licenses\.md, about\.txt, the share picture, the list of ways back\)\s*$/);

    // A page more than the wallet takes: the main site would be told that a card on it works.
    const more = JSON.parse(AGREED) as { steps: Record<string, string[]> };
    more.steps['pass-it-on']?.push('/rabbit-hole/utxos');
    writeFileSync(file, `${JSON.stringify(more, null, 2)}\n`);
    const added = guard(copy);
    assert.equal(added.code, 1, added.said);
    assert.match(added.said, DIFFERS);
    // A page fewer: an older list, from before a rabbit hole had its card.
    const fewer = JSON.parse(AGREED) as { steps: Record<string, string[]> };
    fewer.steps['waiting-room'] = (fewer.steps['waiting-room'] ?? []).filter((path) => !path.startsWith('/rabbit-hole/'));
    writeFileSync(file, `${JSON.stringify(fewer, null, 2)}\n`);
    assert.match(guard(copy).said, DIFFERS);
    // The same list written another way is not the file the build writes: a mark in front, one line, no line break at the end.
    for (const other of [`${MARK}${AGREED}`, `${JSON.stringify(JSON.parse(AGREED))}\n`, AGREED.trimEnd(), '', '{}\n']) {
      writeFileSync(file, other);
      const changed = guard(copy);
      assert.equal(changed.code, 1, JSON.stringify(other.slice(0, 30)));
      assert.match(changed.said, DIFFERS);
      assert.doesNotMatch(changed.said, MISSING);
    }
    // No file at all.
    rmSync(file);
    const missing = guard(copy);
    assert.equal(missing.code, 1, missing.said);
    assert.match(missing.said, MISSING);
    assert.doesNotMatch(missing.said, DIFFERS);
    // Put back as the build made it, the build passes again: nothing else in the copy was the cause.
    writeFileSync(file, AGREED);
    assert.equal(guard(copy).code, 0);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});
