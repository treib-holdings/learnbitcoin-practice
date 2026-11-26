// The hand-over between a rabbit hole of the main site and the practice
// wallet, through the real screens: a reader who came from a rabbit hole to
// do a step ends up back in that rabbit hole, at the card they pressed.
//
// A rabbit hole is one of the main site's deeper pages. A few of them hold
// the card of a step, as the step's own chapter does, and such a card leads
// into the wallet with "?from=<the rabbit hole's page>". For that reader
// three things on a step's screens read differently, and nothing else does:
//
//   - the step's opening leaves out the sentence about its chapter: this
//     reader came from another page, and may never have read the chapter;
//   - the line under it names the rabbit hole they came from, where another
//     reader finds the chapter's number and title;
//   - the link back says "Back to the rabbit hole", in Spanish "Volver al
//     tema", and leads to that page: under the opening, on the done card
//     and on the strip.
//
// The wallet takes a way back only from its own closed list of pages
// (app/src/lib/doit/steps.ts), so a rabbit hole that is listed for another
// step is no way back, and neither is a page that is not listed at all.
//
//   1. "Hold some" from an empty browser to done, arriving from the card
//      in the rabbit hole with the key bitcoin-faucet-2010: by Create, the
//      faucet and a block, with the link back read at every stop
//   2. the words and the links for every other case, from notes put in the
//      browser: the Spanish page, a page the main site has in English only,
//      a page listed for another step, the detour through "Pass it on", the
//      page that holds two cards, the strip on phones, and the wallet's own
//      list of steps, which is as it was
//
// A rabbit hole's title is in the app's table and nowhere else, so no
// scenario holds one: a rabbit hole is named here by its key, which is the
// last part of its English address, and what a screen shows of it is held
// to what the app's own table gives (doit-helpers.ts).
//
// No scenario here follows a link to the main site: each reads the link's
// address off the page. The first is local only: it asks the faucet (the
// bot check is the harness's stand-in) and makes a block.

import assert from 'node:assert/strict';
import type { EventBody, Lang, StepId } from '@learnbitcoin/practice-contract';
import { fill } from '../../app/src/lib/format.ts';
import { strings } from '../../app/src/strings/index.ts';
import { freshRecord, scenario, type OpenedPage } from './helpers.ts';
import { arrivesAt, attributeOf, botCheckScripts, countOf, createFrom, documentsOf, hook, until, untilPhase } from './journey-helpers.ts';
import {
  PROGRESS_KEY,
  act,
  begin,
  chapterName,
  doIt,
  ends,
  hrefOf,
  isMain,
  ledeFromRabbitHole,
  ledeOf,
  mainSays,
  noteFor,
  noteOf,
  partsOf,
  rabbitHoleName,
  saidDone,
  stepsCounted,
  stripBack,
  stripOf,
  titleOf,
  untilParts,
  untilStrip,
  view,
} from './doit-helpers.ts';

const en = strings.doit.en;
const es = strings.doit.es;

/** The pages of the rabbit holes that hold a card, as the main site writes its own addresses. */
const FAUCET_HOLE = '/rabbit-hole/bitcoin-faucet-2010';
const FAUCET_HOLE_ES = '/es/a-fondo/faucet-de-bitcoin-2010';
const COINS_HOLE = '/rabbit-hole/utxos';
const COINS_HOLE_ES = '/es/a-fondo/utxos';
const ROOM_HOLE = '/rabbit-hole/mempool';
const KEYS_HOLE = '/rabbit-hole/seed-backup-strategies';

/** The chapters' pages, for the readers who do not come from a rabbit hole. */
const KEYS_PAGE = '/journey/be-your-own-bank';

/** The line under a step's title for a reader from a rabbit hole: the rabbit hole by its name, and beside it the link back. */
const holeLine = (key: Parameters<typeof rabbitHoleName>[0], lang: Lang = 'en'): string => `${rabbitHoleName(key, lang)} ${(lang === 'en' ? en : es).backRabbitHole}`;

/** `Back to "Pass it on"`: the words on the button that leads back to a step. */
const backTo = (id: StepId, lang: Lang = 'en'): string => fill((lang === 'en' ? en : es).backTo, { step: titleOf(id, lang) });

/** A button or a link of a done step's card. */
interface Way {
  hook: string;
  words: string;
  href: string | null;
  /** Drawn as the main button: filled. Every other one is an outline. */
  main: boolean;
}

/** The ways on of the done card on screen, in the order they stand. */
const waysOf = (page: OpenedPage): Promise<Way[]> =>
  page.page.$$eval(
    ['step-led', 'step-back', 'step-next', 'step-list'].map((id) => `${hook('step-done')} ${hook(id)}`).join(', '),
    (links) =>
      links.map((link) => ({
        hook: link.getAttribute('data-testid') ?? '',
        words: (link.textContent ?? '').replace(/\s+/g, ' ').trim(),
        href: link.getAttribute('href'),
        main: getComputedStyle(link).backgroundColor !== 'rgba(0, 0, 0, 0)',
      })),
  );

/** Where the strip's two links stand. */
interface StripLinks {
  /** How many lines each link's words take. */
  lines: [back: number, site: number];
  /** The two start at the same height. */
  level: boolean;
  /** The link back to the main site stands to the right of the link back to the step. */
  beside: boolean;
  /** Both end inside the screen's width. */
  inside: boolean;
}

const stripLinks = (page: OpenedPage): Promise<StripLinks> =>
  page.page.evaluate(() => {
    const back = document.querySelector('[data-testid="strip-back"]');
    const site = document.querySelector('[data-testid="strip-chapter"]');
    if (back === null || site === null) throw new Error('the strip has not both links');
    const a = back.getBoundingClientRect();
    const b = site.getBoundingClientRect();
    return {
      lines: [back.getClientRects().length, site.getClientRects().length] as [number, number],
      level: Math.abs(a.top - b.top) < 1,
      beside: b.left >= a.right,
      inside: a.left >= 0 && a.right <= window.innerWidth && b.left >= 0 && b.right <= window.innerWidth,
    };
  });

const ON_ONE_LINE: StripLinks = { lines: [1, 1], level: true, beside: true, inside: true };

scenario(
  'Hold some, from an empty browser to done, arriving from the card in a rabbit hole: the screen opens without the chapter\'s sentence and names the rabbit hole, "Back to the rabbit hole" leads to the card the reader pressed at every stop, on the step and on the strip, and once the block has come it leads there with the step marked as done',
  { localOnly: true, timeout: 200_000 },
  async (s) => {
    const site = s.stack.config.siteUrl;
    const STEP = 'hold-some';
    const card = `${site}${FAUCET_HOLE}#do-${STEP}`;
    const reader = await begin(s, `/do/${STEP}?from=${FAUCET_HOLE}`);
    const { page } = reader;

    // -- The step's screen, opened from the rabbit hole's card. --
    await page.waitFor('step-parts');
    assert.equal(await page.text('step-title'), en['title_hold-some']);
    assert.deepEqual(await partsOf(page), ['now', 'later', 'later']);
    // The opening is the one without the chapter's sentence, and the step's own lede is not on the screen.
    assert.ok(await mainSays(page, ledeFromRabbitHole(STEP)), ledeFromRabbitHole(STEP));
    assert.equal(ledeFromRabbitHole(STEP), en['ledeRabbitHole_hold-some']);
    assert.equal(await mainSays(page, ledeOf(STEP)), false, 'the sentence about the chapter is not shown to this reader');
    // The line under it names the rabbit hole, in the chapter's place, and the link beside it says where it leads.
    assert.equal(await page.text('step-chapter'), holeLine('bitcoin-faucet-2010'));
    assert.equal(await mainSays(page, chapterName('bitcoin')), false, 'the chapter\'s heading is not shown to this reader');
    assert.equal(await page.text('step-back'), en.backRabbitHole);
    assert.equal(await hrefOf(page, 'step-back'), card);
    // It stays in this tab, and nothing on it asks for a referrer to be sent: the page's own policy sends none.
    assert.deepEqual(
      await page.page.$eval(hook('step-back'), (link) => [link.getAttribute('referrerpolicy'), link.getAttribute('rel'), link.getAttribute('target')]),
      [null, null, null],
    );
    assert.doesNotMatch(await page.page.$eval('main', (main) => main.textContent ?? ''), /[{}]/);
    // The note keeps the way back: the rabbit hole's page, as the address named it.
    const opened = await noteOf(page);
    assert.deepEqual(opened?.steps, { 'hold-some': { started: true, from: FAUCET_HOLE } });
    assert.equal(opened?.following, STEP);

    // -- Part 1: make a practice wallet, through the real Create screen. The strip goes along, and carries the
    //    way back to the rabbit hole from the first screen on: this reader came from the main site. --
    await act(page, '/new');
    await untilStrip(page, STEP, 'part');
    assert.deepEqual([await page.text('strip-back'), await page.text('strip-chapter')], [en.stripBack, en.backRabbitHole]);
    assert.deepEqual([await hrefOf(page, 'strip-back'), await hrefOf(page, 'strip-chapter')], [`/do/${STEP}`, card]);
    const made = await createFrom(page, 'create-words');
    const { record, words } = made;
    await untilStrip(page, STEP, 'part');
    assert.equal(await hrefOf(page, 'strip-chapter'), card, 'on "Wallet made"');
    await stripBack(page, STEP);
    assert.deepEqual(await partsOf(page), ['ticked', 'now', 'later']);
    assert.equal(await page.text('step-chapter'), holeLine('bitcoin-faucet-2010'));
    assert.equal(await hrefOf(page, 'step-back'), card);

    // -- Part 2: ask the faucet. Its bot check comes into the page, and the coins arrive unconfirmed. --
    const documents = documentsOf(page);
    await act(page, '/wallet/receive');
    await page.waitFor('faucet-ask');
    const address = await page.text('receive-address');
    assert.equal(address, record.firstAddress);
    await page.click('faucet-ask');
    await untilPhase(page, 'arrived');
    const faucetTxid = ((await attributeOf(page, 'faucet-tx-link', 'href')) ?? '').slice(-64);
    assert.match(faucetTxid, /^[0-9a-f]{64}$/);
    await untilStrip(page, STEP, 'waiting');
    assert.deepEqual([await page.text('strip-chapter'), await hrefOf(page, 'strip-chapter')], [en.backRabbitHole, card]);

    // -- The bot check's script has been in the page: the way back to the step loads a page, and the step, its
    //    words and its way back are the same on the far side of that load. --
    assert.equal(await botCheckScripts(page), 1);
    await stripBack(page, STEP, { load: true });
    assert.equal(documentsOf(page), documents + 1);
    await untilParts(page, ['ticked', 'ticked', 'now']);
    assert.ok(await mainSays(page, ledeFromRabbitHole(STEP)));
    assert.equal(await page.text('step-chapter'), holeLine('bitcoin-faucet-2010'));
    assert.equal(await hrefOf(page, 'step-back'), card, 'the way back is kept across the page load');

    // -- Part 3: a block takes the coins in while this screen stays open. It finishes the step. --
    page.forgetStatus();
    await s.network.nextBlock();
    await page.waitFor('step-done');
    assert.equal(await page.waitForStatus(saidDone(STEP)), saidDone(STEP));

    // -- Done: the card's main button is the way back to the rabbit hole, and its address now says that the
    //    step is done. No "Next step": the reader came from that page to do this one thing. --
    const done = await noteOf(page);
    const note = done?.steps[STEP];
    assert.ok(note?.doneAt !== undefined);
    assert.deepEqual(done, { v: 1, following: null, steps: { 'hold-some': { started: true, doneAt: note.doneAt, from: FAUCET_HOLE, parts: { 1: true, 2: true, 3: true } } } });
    assert.deepEqual(await waysOf(page), [
      { hook: 'step-back', words: en.backRabbitHole, href: `${site}${FAUCET_HOLE}#done=${STEP}`, main: true },
      { hook: 'step-list', words: en.allSteps, href: '/do', main: false },
    ]);
    assert.equal(await isMain(page, 'step-back'), true);
    assert.equal(await page.page.$eval(hook('step-back'), (link) => link.getAttribute('referrerpolicy')), null);
    // The line above the card still names the rabbit hole, and holds no second link: the way back is the card's button.
    assert.equal(await page.text('step-chapter'), rabbitHoleName('bitcoin-faucet-2010'));
    assert.equal(await countOf(page, 'step-back'), 1);

    // -- The list says that the step is done, under its chapter as ever: a rabbit hole is no heading there. --
    await page.click('step-list');
    await arrivesAt(page, '/do');
    assert.equal(await page.page.$eval(`li[data-step="${STEP}"] ${hook('do-state')}`, (state) => state.getAttribute('data-state')), 'done');
    assert.deepEqual(await page.texts('do-chapter'), [chapterName('bitcoin'), chapterName('payment'), chapterName('keys')]);
    assert.equal(await stripOf(page), null);

    assert.deepEqual(stepsCounted(s), { 'hold-some': 1 });
    await ends(
      s,
      reader,
      [
        view('/do/hold-some'),
        view('/new'),
        { name: 'Wallet created', path: '/new', value: 'words' },
        view('/wallet/backup'),
        { name: 'Words shown', path: '/wallet/backup', value: 'words' },
        view('/do/hold-some'),
        view('/wallet/receive'),
        { name: 'Faucet', path: '/wallet/receive', value: 'ok' },
        view('/do/hold-some'),
        doIt('/do/hold-some', STEP),
        view('/do'),
      ],
      { records: [record], words: [words], addresses: [address], txids: [faucetTxid] },
    );
  },
);

scenario(
  'A reader from a rabbit hole, case by case: the Spanish page, a page the main site has in English only, a page that is listed for another step, the detour through "Pass it on", the page that holds two cards, the strip at 320 and 375 px, and the wallet\'s own list of steps, which names no rabbit hole',
  { timeout: 240_000 },
  async (s) => {
    const site = s.stack.config.siteUrl;
    const at = Date.now();
    const record = freshRecord();
    assert.ok(record.mnemonic !== undefined);
    const words = record.mnemonic.split(' ');
    const counted: EventBody[] = [];

    // -- "There are no balances", from the card in the rabbit hole with the key utxos, with a wallet that has
    //    sent nothing. --
    const reader = await begin(s, `/do/no-balances?from=${COINS_HOLE}`, { record });
    const { page } = reader;
    counted.push(view('/do/no-balances'));
    await page.waitFor('step-parts');
    const coinsCard = `${site}${COINS_HOLE}#do-no-balances`;
    assert.ok(await mainSays(page, ledeFromRabbitHole('no-balances')));
    assert.equal(await mainSays(page, ledeOf('no-balances')), false);
    assert.equal(await page.text('step-chapter'), holeLine('utxos'));
    assert.equal(await hrefOf(page, 'step-back'), coinsCard);
    assert.deepEqual((await noteOf(page))?.steps, { 'no-balances': { started: true, from: COINS_HOLE } });

    // -- The detour. The step needs a payment the wallet has sent, and names "Pass it on" for it. The press is
    //    remembered, because this reader came from the main site: "Pass it on" then opens for them without its
    //    chapter's sentence too, names the rabbit hole they came from, and leads back to the card they pressed
    //    there. That page holds no card for "Pass it on". --
    await until(async () => (await countOf(page, 'step-need-link')) === 1, 'the need of "There are no balances" names a step');
    assert.equal(await hrefOf(page, 'step-need-link'), '/do/pass-it-on');
    await page.click('step-need-link');
    await arrivesAt(page, '/do/pass-it-on');
    await page.waitFor('step-parts');
    counted.push(view('/do/pass-it-on'));
    assert.deepEqual((await noteOf(page))?.steps, { 'pass-it-on': { started: true, cameFor: 'no-balances' }, 'no-balances': { started: true, from: COINS_HOLE } });
    assert.equal(await page.text('step-title'), en['title_pass-it-on']);
    assert.ok(await mainSays(page, ledeFromRabbitHole('pass-it-on')));
    assert.equal(ledeFromRabbitHole('pass-it-on'), en['ledeRabbitHole_pass-it-on']);
    assert.equal(await mainSays(page, ledeOf('pass-it-on')), false);
    assert.equal(await page.text('step-chapter'), holeLine('utxos'));
    assert.equal(await hrefOf(page, 'step-back'), coinsCard);

    /** Puts a note in this browser behind the app's back, and loads a screen. `seen` is the path that screen is counted under. */
    const openWith = async (stored: string | null, path: string, wait: string, seen = path): Promise<void> => {
      await page.goto('/robots.txt');
      await page.store(PROGRESS_KEY, stored);
      await page.goto(path);
      await page.waitFor(wait);
      counted.push(view(seen));
    };
    const doneParts = { 1: true, 2: true, 3: true } as const;

    // -- "Pass it on" done on that detour: its card leads back to the step the reader came for first, and its
    //    second button to the rabbit hole, at the card they pressed. Never with "Pass it on" marked: the page
    //    has no card for it. --
    const detourDone = noteFor({
      following: null,
      steps: { 'pass-it-on': { started: true, doneAt: at, cameFor: 'no-balances', parts: doneParts }, 'no-balances': { started: true, from: COINS_HOLE } },
    });
    await openWith(detourDone, '/do/pass-it-on', 'step-done');
    assert.deepEqual(await waysOf(page), [
      { hook: 'step-led', words: backTo('no-balances'), href: '/do/no-balances', main: true },
      { hook: 'step-back', words: en.backRabbitHole, href: coinsCard, main: false },
      { hook: 'step-list', words: en.allSteps, href: '/do', main: false },
    ]);
    // Back on "There are no balances", done: marked on the rabbit hole, and "Pass it on" is not named there.
    const bothDone = noteFor({
      following: null,
      steps: { 'pass-it-on': { started: true, doneAt: at, parts: doneParts }, 'no-balances': { started: true, doneAt: at + 1, from: COINS_HOLE, parts: doneParts } },
    });
    await openWith(bothDone, '/do/no-balances', 'step-done');
    assert.deepEqual(await waysOf(page), [
      { hook: 'step-back', words: en.backRabbitHole, href: `${site}${COINS_HOLE}#done=no-balances`, main: true },
      { hook: 'step-list', words: en.allSteps, href: '/do', main: false },
    ]);
    // And "Pass it on", which no card led to, is a step of its chapter again: the chapter's words, and the
    // chapter's own ending, which names both of its done steps.
    await openWith(bothDone, '/do/pass-it-on', 'step-done');
    assert.equal(await page.text('step-chapter'), chapterName('payment'));
    assert.deepEqual((await waysOf(page)).map((way) => [way.hook, way.words, way.href]), [
      ['step-back', en.back, `${site}/journey/how-bitcoin-works#done=pass-it-on,no-balances`],
      ['step-next', fill(en.next, { step: titleOf('no-balances') }), '/do/no-balances'],
      ['step-list', en.allSteps, '/do'],
    ]);

    // -- In Spanish, from the Spanish page of the rabbit hole with the key bitcoin-faucet-2010. --
    await openWith(null, `/es/do/hold-some?from=${FAUCET_HOLE_ES}`, 'step-parts', '/es/do/hold-some');
    assert.equal(await page.page.evaluate(() => document.documentElement.lang), 'es');
    assert.ok(await mainSays(page, ledeFromRabbitHole('hold-some', 'es')));
    assert.equal(ledeFromRabbitHole('hold-some', 'es'), es['ledeRabbitHole_hold-some']);
    assert.equal(await mainSays(page, ledeOf('hold-some', 'es')), false);
    assert.equal(await page.text('step-chapter'), holeLine('bitcoin-faucet-2010', 'es'));
    assert.equal(await page.text('step-back'), es.backRabbitHole);
    assert.equal(await hrefOf(page, 'step-back'), `${site}${FAUCET_HOLE_ES}#do-hold-some`);
    assert.deepEqual((await noteOf(page))?.steps['hold-some']?.from, FAUCET_HOLE_ES);
    // The same reader, with the wallet read in English: the link still leads to the Spanish page they came from.
    await page.goto('/do/hold-some');
    await page.waitFor('step-parts');
    counted.push(view('/do/hold-some'));
    assert.equal(await page.text('step-chapter'), holeLine('bitcoin-faucet-2010'));
    assert.equal(await hrefOf(page, 'step-back'), `${site}${FAUCET_HOLE_ES}#do-hold-some`);

    // -- A page the main site has in English only, with the wallet read in Spanish: the Spanish words, the
    //    page's own name (it has no other), and the page the reader came from. "The waiting room" has the one
    //    lede for every reader: it names no chapter. --
    await openWith(null, `/es/do/waiting-room?from=${ROOM_HOLE}`, 'step-parts', '/es/do/waiting-room');
    assert.ok(await mainSays(page, ledeOf('waiting-room', 'es')));
    assert.equal(ledeFromRabbitHole('waiting-room', 'es'), ledeOf('waiting-room', 'es'));
    assert.equal(await page.text('step-chapter'), holeLine('mempool', 'es'));
    assert.equal(rabbitHoleName('mempool', 'es').startsWith('A fondo, "'), true);
    assert.equal(await hrefOf(page, 'step-back'), `${site}${ROOM_HOLE}#do-waiting-room`);
    // The Spanish form of that page is no page the wallet knows: nothing of it is kept, and the step is the chapter's.
    await openWith(null, '/es/do/waiting-room?from=/es/a-fondo/mempool', 'step-parts', '/es/do/waiting-room');
    assert.deepEqual((await noteOf(page))?.steps, { 'waiting-room': { started: true } });
    assert.equal(await page.text('step-chapter'), `${chapterName('payment', 'es')} ${es.back}`);
    assert.equal(await hrefOf(page, 'step-back'), `${site}/es/recorrido/como-funciona-bitcoin#do-waiting-room`);

    // -- A rabbit hole that is listed for another step is no way back: the step opens as from the wallet's own
    //    list, with its chapter's sentence, its chapter's name and "Back to the chapter". --
    for (const from of [COINS_HOLE, FAUCET_HOLE, ROOM_HOLE, '/rabbit-hole/coin-selection', `${KEYS_HOLE}/`]) {
      await openWith(null, `/do/the-seed?from=${from}`, 'step-parts', '/do/the-seed');
      assert.deepEqual((await noteOf(page))?.steps, { 'the-seed': { started: true } }, from);
      assert.ok(await mainSays(page, ledeOf('the-seed')), from);
      assert.equal(await page.text('step-chapter'), `${chapterName('keys')} ${en.back}`, from);
      assert.equal(await hrefOf(page, 'step-back'), `${site}${KEYS_PAGE}#do-the-seed`, from);
    }

    // -- The page that holds two cards: "The seed" done from its card there, with the drill done too. Both are
    //    named, the one being left first. And no "Next step", though the chapter has one for "The seed": this
    //    reader goes back to the page they came from. --
    const twoCards = noteFor({
      following: null,
      steps: {
        'the-seed': { started: true, doneAt: at, from: KEYS_HOLE, wallet: record.fingerprint, parts: doneParts },
        'prove-the-backup': { started: true, doneAt: at + 1, was: 'words', parts: { 1: true, 2: true, 3: true, 4: true } },
      },
    });
    await openWith(twoCards, '/do/the-seed', 'step-done');
    assert.equal(await page.text('step-chapter'), rabbitHoleName('seed-backup-strategies'));
    assert.deepEqual(await waysOf(page), [
      { hook: 'step-back', words: en.backRabbitHole, href: `${site}${KEYS_HOLE}#done=the-seed,prove-the-backup`, main: true },
      { hook: 'step-list', words: en.allSteps, href: '/do', main: false },
    ]);
    // The drill, which no card led to in this note, goes back to its chapter, and names both there.
    await openWith(twoCards, '/do/prove-the-backup', 'step-done');
    assert.equal(await page.text('step-chapter'), chapterName('keys'));
    assert.equal(await hrefOf(page, 'step-back'), `${site}${KEYS_PAGE}#done=prove-the-backup,the-seed`);

    // -- The strip, on a wallet screen, for a step under way that came from a rabbit hole: both ways back, and
    //    the one to the main site says where it leads. --
    const following = (from: string): string => noteFor({ following: 'no-balances', followedAt: at, steps: { 'no-balances': { started: true, from } } });
    await openWith(following(COINS_HOLE), '/wallet/receive', 'receive-address');
    await untilStrip(page, 'no-balances', 'part');
    assert.deepEqual([await page.text('strip-back'), await page.text('strip-chapter')], [en.stripBack, en.backRabbitHole]);
    assert.deepEqual([await hrefOf(page, 'strip-back'), await hrefOf(page, 'strip-chapter')], ['/do/no-balances', coinsCard]);
    assert.deepEqual(
      await page.page.$eval(hook('strip-chapter'), (link) => [link.getAttribute('referrerpolicy'), link.getAttribute('rel'), link.getAttribute('target')]),
      [null, null, null],
    );
    // Done: the strip's link leads to the rabbit hole with the step marked.
    const stripDone = noteFor({ following: 'no-balances', followedAt: at, steps: { 'no-balances': { started: true, doneAt: at, from: COINS_HOLE_ES, parts: doneParts } } });
    await openWith(stripDone, '/es/wallet/receive', 'receive-address');
    await untilStrip(page, 'no-balances', 'done');
    assert.deepEqual([await page.text('strip-chapter'), await hrefOf(page, 'strip-chapter')], [es.backRabbitHole, `${site}${COINS_HOLE_ES}#done=no-balances`]);

    // -- On a phone, at 320 and 375 px, in English and in Spanish: neither link breaks inside itself, neither
    //    runs past the line it stands on, and the page is no wider than the screen. The two share one line
    //    wherever both fit it. The English pair is the longest the strip ever carries, and at 320 px it does
    //    not fit one line: there the link to the rabbit hole stands whole on a line of its own, under the link
    //    to the step. --
    const room: string[] = [];
    for (const width of [320, 375]) {
      await page.page.setViewport({ width, height: 667, deviceScaleFactor: 1 });
      for (const lang of ['en', 'es'] as const) {
        const prefix = lang === 'en' ? '' : '/es';
        const t = lang === 'en' ? en : es;
        const what = `${width} px, ${lang}`;
        await openWith(following(lang === 'en' ? COINS_HOLE : COINS_HOLE_ES), `${prefix}/wallet/receive`, 'receive-address');
        await untilStrip(page, 'no-balances', 'part');
        assert.deepEqual([await page.text('strip-back'), await page.text('strip-chapter')], [t.stripBack, t.backRabbitHole], what);
        const links = await stripLinks(page);
        if (width === 320 && lang === 'en') assert.deepEqual(links, { lines: [1, 1], level: false, beside: false, inside: true }, what);
        else assert.deepEqual(links, ON_ONE_LINE, what);
        assert.equal(await page.sidewaysScroll(), 0, `${what}: the page scrolls sideways`);
        // How much of the line the two links leave free, in px: the room is said, so that a longer label shows here first.
        const spare = await page.page.evaluate(() => {
          const row = document.querySelector('[data-testid="strip-chapter"]')?.parentElement;
          const last = document.querySelector('[data-testid="strip-chapter"]');
          return row === null || row === undefined || last === null ? -1 : Math.floor(row.getBoundingClientRect().right - last.getBoundingClientRect().right);
        });
        assert.ok(spare >= 0, `${what}: the links end ${-spare} px past their line`);
        room.push(`${what}: ${spare} px`);
        // The step's own screen at that width: the line that names the rabbit hole and its link fit the screen too.
        await page.goto(`${prefix}/do/no-balances`);
        await page.waitFor('step-parts');
        counted.push(view(`${prefix}/do/no-balances`));
        assert.equal(await page.text('step-chapter'), holeLine('utxos', lang), what);
        assert.equal(await page.sidewaysScroll(), 0, `${what}: the step's screen scrolls sideways`);
      }
    }

    console.log(`the strip's two links for a reader from a rabbit hole, room left on their line: ${room.join('; ')}`);

    // -- The wallet's own list of steps is as it was: the steps stand under their three chapters, and a rabbit
    //    hole is no heading there, whatever the note says of where a reader came from. --
    await page.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
    await openWith(following(COINS_HOLE), '/do', 'do-list');
    assert.deepEqual(await page.texts('do-chapter'), [chapterName('bitcoin'), chapterName('payment'), chapterName('keys')]);
    assert.equal(await mainSays(page, rabbitHoleName('utxos')), false);

    assert.deepEqual(stepsCounted(s), {});
    await ends(s, reader, counted, { records: [record], words: [words], addresses: [record.firstAddress], txids: [] });
  },
);
