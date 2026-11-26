// Checks a running practice wallet from the outside: the headers its pages
// are served with, which pages a search engine may list, and that the Worker
// answers its own paths in its own way.
//
//   node tools/live-check/live-check.ts https://practice.learnbitcoin.com
//   node tools/live-check/live-check.ts http://localhost:8787       (pnpm dev, after pnpm build)
//
// It prints one line per check and exits with 1 if any failed (2 when it was
// not told where to look). It only reads, except for two POSTs that must be
// refused. It needs nothing but Node.
//
// One request goes by what the site's own settings say. While GET
// /api/config says that the pot's counts are off, which is how the Worker
// ships, the check asks for the counts once and expects the answer of a
// path the Worker does not know. Asked that way the request costs the
// practice network nothing. Where the settings say that the counts are on,
// it does not ask for them at all.
//
// What it expects comes from two places. The pages' headers are read from
// app/public/_headers, the file the build ships, so a deploy that lost the
// file, or serves an old one, shows. The Content-Security-Policy is also
// written out below a second time, on purpose: loosening the policy then
// takes a change in two places, and this check fails until both agree.
//
// What one page must carry is worked out from that file for the page's own
// path: the headers of every block whose path matches it. Cloudflare's rule
// for matching a path is written out below, since this script imports
// nothing from the rest of the repository. A header the file names for
// other paths only must be absent.
//
// The file is not taken at its word for everything, since a mistake in it
// would then pass: the site would be serving just what the file says. So
// three more things are said outright below, whatever the file says. The
// home page comes without X-Robots-Tag, since it is the one page a search
// engine may list. Every other page this check asks for is marked, with
// "X-Robots-Tag: noindex". And no page's Strict-Transport-Security has a
// shorter max-age than the one this script holds for the Worker's own
// answers.
//
// Every header is compared letter for letter, but one. A
// Strict-Transport-Security passes with a max-age at least as long as the
// one expected, whatever else it says. Our files send a plain
// "max-age=31536000". On the deployed site every answer carries
// "max-age=31536000; includeSubDomains; preload", and so does the main
// site on the same domain, which this repository does not serve: so the
// header is put on after the Worker has answered. (Cloudflare has a
// setting that does this for a whole domain. Whether that is what does it
// here has not been looked at.) The longer value is stricter, not weaker,
// and ours stays in the files as the floor under it.
//
// One file is held to more than its headers: /about.txt, the About page's
// string table, which the page's <noscript> lines send a reader without
// JavaScript to. It must come as plain text, it must start with a byte
// order mark (the three bytes EF BB BF), and behind the mark it must be
// the text of app/src/strings/about.ts as the repository has it.
//
// The mark is there because half of the file is Spanish, and the header
// does not say that the file is UTF-8. The deployed site sends a text
// file's type with no charset: it has been seen to send "text/plain" for
// this file and for robots.txt, "text/html" for the page,
// "text/javascript" for the script, "text/css" for the stylesheet and
// "text/markdown" for licenses.md. (The tool that deploys the site hands
// each of them over with "; charset=utf-8" behind its type. The site sends
// the bare type all the same.) Told no charset, Chromium and WebKit have
// both been seen to read this file, without the mark, as windows-1252 and
// to show its accented letters broken: "prÃ¡ctica" where the file says
// "práctica". A browser that finds the mark reads the file as UTF-8
// whatever the header says. So the header is held to the kind of file it
// names, "text/plain", with a charset behind it or with none, and the file
// is held to the mark. A header that names two types names no one kind,
// and fails. A host that has no such file answers with the app's page, as
// "text/html": that fails the kind, the mark and the text.
//
// A second file is held to what it says: /do-it-pages.json, the list of
// ways back. For each "Do it" step it names the pages of the main site that
// the wallet leads a reader back to: the two pages of the step's chapter,
// and the rabbit holes that hold the step's card. The main site's deploy
// reads that file from the live wallet before it publishes a card, so a
// wrong list there does harm on another site: a page too many, and a card
// goes out whose way back the wallet ignores. The list is written out
// below a second time, on purpose, as the policy is: a page joins or leaves
// it by a change in two places (the app's table, app/src/lib/doit/steps.ts,
// and here), and this check fails until both agree and the deployed site
// serves the result. The file must come as JSON, with no byte order mark in
// front, and hold version 1 and exactly those pages for exactly those
// steps. The order of the pages in a step's list is held to nothing: it
// carries no meaning. A host that has no such file answers with the app's
// page, as "text/html": that fails the kind and the list.

import { readFileSync } from 'node:fs';

/** The pages' Content-Security-Policy, exactly (SPEC section 11). */
export const PAGE_CSP =
  "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; style-src 'self'; img-src 'self'; font-src 'self'; " +
  "connect-src 'self'; frame-src https://challenges.cloudflare.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** What every answer written by the Worker carries (worker/src/headers.ts). */
export const WORKER_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'strict-transport-security': 'max-age=31536000',
};

/**
 * The shortest Strict-Transport-Security a page may come with, whatever the
 * headers file says: the one this script holds for the Worker's own answers.
 */
const PAGE_STS_FLOOR = WORKER_HEADERS['strict-transport-security']!;

const JSON_TYPE = 'application/json; charset=utf-8';

/** A page of the app that is no file: the server has to answer it with the app itself. */
const DEEP_PATH = '/wallet/receive';

/** Another one, with a path of one part: the headers file names such a path in a block of its own. */
const ONE_PART_PATH = '/about';

/** Every page this check asks for. */
const PAGES = [DEEP_PATH, ONE_PART_PATH, '/'];

/** The About page's string table as a file of the site: what a reader without JavaScript is sent to (app/index.html). */
const ABOUT_PATH = '/about.txt';

/**
 * The kind of file it must come as: plain text. What stands behind the kind
 * in the header (a charset, or nothing at all) is held to nothing: the byte
 * order mark at the start of the file is what says that it is UTF-8 (the
 * top of this file says why).
 */
const ABOUT_KIND = 'text/plain';

/** The list of ways back as a file of the site: what the main site's deploy asks the wallet for (app/build/do-it-pages.ts). */
const PAGES_PATH = '/do-it-pages.json';

/** The kind of file it must come as. What stands behind the kind in the header is held to nothing: the file is plain ASCII. */
const PAGES_KIND = 'application/json';

/** The version of the list's shape that this check knows. */
const PAGES_VERSION = 1;

/**
 * The ways back the wallet takes, step by step, exactly: for each of the six steps the two pages of its
 * chapter on the main site, English and Spanish, and then the pages of the rabbit holes that hold its card.
 * Written out by hand, since this script imports nothing from the rest of the repository: so only a test can
 * hold it to the app's own table, and e2e/test/live-check.test.ts does.
 */
export const WAYS_BACK: Readonly<Record<string, readonly string[]>> = {
  'hold-some': ['/journey/what-bitcoin-actually-is', '/es/recorrido/que-es-bitcoin-en-realidad', '/rabbit-hole/bitcoin-faucet-2010', '/es/a-fondo/faucet-de-bitcoin-2010'],
  'pass-it-on': ['/journey/how-bitcoin-works', '/es/recorrido/como-funciona-bitcoin'],
  'no-balances': ['/journey/how-bitcoin-works', '/es/recorrido/como-funciona-bitcoin', '/rabbit-hole/utxos', '/es/a-fondo/utxos'],
  'waiting-room': ['/journey/how-bitcoin-works', '/es/recorrido/como-funciona-bitcoin', '/rabbit-hole/mempool'],
  'the-seed': ['/journey/be-your-own-bank', '/es/recorrido/se-tu-propio-banco', '/rabbit-hole/seed-backup-strategies'],
  'prove-the-backup': ['/journey/be-your-own-bank', '/es/recorrido/se-tu-propio-banco', '/rabbit-hole/seed-backup-strategies'],
};

/**
 * The keys of GET /api/config, and the kind of value each holds (contract/src/index.ts, AppConfig). The list is
 * written out by hand, since this script imports nothing from the rest of the repository, so nothing but a test
 * can hold it to the contract: e2e/test/live-check.test.ts takes each key of the Worker's own answer away in
 * turn, and this check must then name it as missing. A setting that is added to the contract and not here
 * fails there.
 *
 * `potCounts` says whether the pot's counts can be had. It is false as the Worker ships (POT_COUNTS in
 * worker/wrangler.jsonc), and what is expected of GET /api/pot/stats goes by it (POT_STATS_PATH below).
 */
const CONFIG_KEYS: Readonly<Record<string, 'string' | 'number' | 'boolean'>> = {
  turnstileSiteKey: 'string',
  explorerUrl: 'string',
  electrumHost: 'string',
  electrumPort: 'number',
  siteUrl: 'string',
  sourceUrl: 'string',
  passkeyHost: 'string',
  faucetSats: 'number',
  blockSeconds: 'number',
  events: 'boolean',
  potCounts: 'boolean',
};

/** A path under /api/ that the Worker does not know: what it answers here is its answer to any unknown path. */
const UNKNOWN_PATH = '/api/no-such-path';

/**
 * The pot's counts (contract/src/index.ts, API.potStats). While the site's settings say that the counts
 * cannot be had (`potCounts` false), the Worker does not know this path: it must answer it exactly as it
 * answers UNKNOWN_PATH. Asked that way the request costs the practice network nothing: the Worker counts
 * nothing at its limiter and asks its origin nothing. Where the settings say true, this check does not ask
 * at all: an answered look can cost the practice network a reading of the pot's coins.
 */
const POT_STATS_PATH = '/api/pot/stats';

export interface Check {
  name: string;
  ok: boolean;
  /** For a failed check: what was expected and what came. */
  detail: string;
}

/** One block of _headers. */
export interface HeaderBlock {
  /** The path as written: "/*", "/:part". */
  path: string;
  /** The path as a pattern for a whole request path. */
  pattern: RegExp;
  /** The headers the block adds, with lower-case names. */
  set: [name: string, value: string][];
}

export interface Expectations {
  /** The blocks of _headers, in the order written. */
  blocks: HeaderBlock[];
  /** The text of robots.txt. */
  robots: string;
  /** The text of app/src/strings/about.ts: what /about.txt must hold behind its byte order mark, to the character. */
  about: string;
}

/**
 * A block's path as a pattern, made the way Cloudflare's file server makes
 * it. Every character stands for itself, with two exceptions: a "*" takes
 * any run of characters (and is named "splat"), and a ":name" takes one or
 * more characters that are not a slash. The pattern covers the whole path.
 */
function pathPattern(path: string): RegExp {
  let source = path
    .split('*')
    .map((part) => part.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&'))
    .join('(?<splat>.*)');
  // The names are found once, and each is then replaced wherever it is written.
  for (const [written, name] of source.matchAll(/:([A-Za-z]\w*)/g)) source = source.split(written).join(`(?<${name}>[^/]+)`);
  return new RegExp(`^${source}$`);
}

/**
 * A block's path as Cloudflare's parser reads it, or null if it cannot be
 * read. The parser, as it ships in wrangler, reads a path the way the path
 * of a web address is read before a pattern is made of it, with the same
 * call as this. Most paths come out as they went in. Some do not:
 * "/wallet?tab=1" comes out as "/wallet", "/a/../about" as "/about", and
 * "/{id}" as "/%7Bid%7D".
 */
function pathAsRead(path: string): string | null {
  try {
    return new URL(`//${path}`, 'relative://').pathname;
  } catch {
    return null;
  }
}

/**
 * Reads the blocks of the app's _headers file. Header names come back in
 * lower case, and the same name twice in one block is one header, joined
 * with a comma, as Cloudflare reads it.
 *
 * It throws for a file that cannot say what a page must carry. One case is a
 * "! Name" line, which takes a header away that another block added: on the
 * deployed site the home page kept a header that such a line was to take
 * away, so nothing can be worked out from one. Another is a path that
 * Cloudflare would read as another path than the one written: Cloudflare
 * applies the block to the path it read, and the pattern here would be made
 * of the path as written.
 */
export function readExpectations(headersText: string, robots: string, about: string): Expectations {
  const blocks: HeaderBlock[] = [];
  let block: HeaderBlock | null = null;
  for (const raw of headersText.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('/')) {
      if (blocks.some((earlier) => earlier.path === line)) throw new Error(`_headers: the path ${line} twice`);
      const read = pathAsRead(line);
      if (read === null) throw new Error(`_headers: the path ${line} cannot be read as the path of an address`);
      if (read !== line) throw new Error(`_headers: Cloudflare would read the path ${line} as ${read}, and what a page must carry cannot be worked out from the path as written`);
      let pattern: RegExp;
      try {
        pattern = pathPattern(line);
      } catch {
        throw new Error(`_headers: no pattern can be made of the path ${line}`);
      }
      block = { path: line, pattern, set: [] };
      blocks.push(block);
    } else if (/^[^\s/:]+:\/\//.test(line)) {
      // Cloudflare takes such a line as a rule for one host. Read as "Name: value" it would be a header named "https".
      throw new Error(`_headers: the line ${JSON.stringify(raw)} is a rule for one host, and this check works out what a page must carry from its path alone`);
    } else if (block !== null && line.startsWith('! ')) {
      throw new Error(`_headers: the line ${JSON.stringify(raw)} takes a header away, and what a page must carry cannot be worked out from such a line`);
    } else if (block !== null && line.includes(':')) {
      const colon = line.indexOf(':');
      const name = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      const earlier = block.set.find(([known]) => known === name);
      if (earlier) earlier[1] = `${earlier[1]}, ${value}`;
      else block.set.push([name, value]);
    } else {
      throw new Error(`_headers: cannot read the line ${JSON.stringify(raw)}`);
    }
  }
  if (!blocks.some((each) => each.path === '/*' && each.set.length > 0)) throw new Error('_headers: no "/*" block');
  const expect = { blocks, robots, about };
  // Fails here, before anything is asked, if the file cannot say what one of the pages, or the text file, must carry.
  for (const path of [...PAGES, ABOUT_PATH]) expectedHeaders(expect, path);
  return expect;
}

/**
 * What a path must carry, worked out from the file: for every header the
 * file names in any block, the value the blocks that match the path give
 * it, or null where none of them names it (the path must come without it).
 *
 * It throws when two blocks that match the path name the same header.
 * Cloudflare would join their values in the order it applies the blocks in,
 * and for the deployed site that order is not known.
 */
export function expectedHeaders(expect: Expectations, path: string): [name: string, value: string | null][] {
  const carried = new Map<string, string | null>();
  for (const block of expect.blocks) for (const [name] of block.set) carried.set(name, null);
  for (const block of expect.blocks) {
    const match = block.pattern.exec(path);
    if (match === null) continue;
    for (const [name, written] of block.set) {
      if (carried.get(name) !== null) throw new Error(`_headers: two blocks that match ${path} name ${name}, so its value would depend on the order the blocks are applied in`);
      // A value may quote what the path's "*" or a ":name" of it stood for, as ":splat" or ":name".
      let value = written;
      for (const [capture, text] of Object.entries(match.groups ?? {})) value = value.replaceAll(`:${capture}`, text);
      carried.set(name, value);
    }
  }
  return [...carried];
}

/**
 * One directive of a Strict-Transport-Security value: a name, or a name and
 * a value. A value in quotes is not taken: see maxAgeOf.
 */
const DIRECTIVE = /^([A-Za-z0-9!#$%&'*+.^_`|~-]+)(?:[ \t]*=[ \t]*([A-Za-z0-9!#$%&'*+.^_`|~-]+))?$/;

/**
 * The max-age of a Strict-Transport-Security value, in seconds, or null for
 * a value that cannot be read. A value is a list of directives with ";"
 * between them: "max-age=31536000", and others that this check does not
 * look into ("includeSubDomains", "preload").
 *
 * It is read strictly. max-age has to be there once, as plain digits, and
 * no directive may come twice: a browser that cannot read the header sets
 * it aside, and the protection with it. Two headers of this name also read
 * as one value that cannot be read, since they arrive joined by a comma.
 *
 * In two places that is stricter than a browser, on purpose. The rule for
 * this header (RFC 6797) lets a browser take a value in quotes
 * (max-age="31536000"): here no value in quotes can be read, whichever
 * directive it belongs to. And it tells a browser to use the first of two
 * headers of this name and pass over the second: here two headers cannot
 * be read where the first would do by itself. The two go together: a comma
 * inside quotes would otherwise let two headers pass as one. In this check
 * a false alarm is better than a false pass.
 */
export function maxAgeOf(value: string): number | null {
  const seen = new Set<string>();
  let seconds: number | null = null;
  for (const part of value.split(';')) {
    // Only a space and a tab are blanks in this header. Any other blank
    // character (a no-break space, say) is part of the text, and a browser
    // sets a header with such a character aside: so it is not trimmed away.
    const piece = part.replace(/^[ \t]+|[ \t]+$/g, '');
    // An empty place between two semicolons, or after the last one, is no fault.
    if (piece === '') continue;
    const directive = DIRECTIVE.exec(piece);
    if (directive === null) return null;
    const name = directive[1]!.toLowerCase();
    if (seen.has(name)) return null;
    seen.add(name);
    // includeSubDomains takes no value. Given one, a browser sets the whole header aside.
    if (name === 'includesubdomains' && directive[2] !== undefined) return null;
    if (name !== 'max-age') continue;
    if (directive[2] === undefined || !/^[0-9]+$/.test(directive[2])) return null;
    seconds = Number(directive[2]);
  }
  return seconds;
}

/**
 * The kind of file a Content-Type names, without what stands behind it, in
 * lower case: "text/plain" for "text/plain", for "text/plain; charset=utf-8"
 * and for "Text/Plain;format=flowed". Null where there is no such header.
 *
 * Null as well for a value with a comma in it, which names no one kind.
 * Two headers of this name arrive as one value, joined by a comma, and a
 * browser may go by another of the two than the first: read up to its
 * first semicolon, "text/plain; charset=utf-8, text/html" would pass for
 * plain text. A comma inside quotes is refused with the rest. That is
 * stricter than a browser, on purpose, as maxAgeOf is: in this check a
 * false alarm is better than a false pass.
 */
function kindOf(type: string | null): string | null {
  if (type === null || type.includes(',')) return null;
  // Only a space and a tab are blanks in a header.
  return type.split(';')[0]!.replace(/^[ \t]+|[ \t]+$/g, '').toLowerCase();
}

/**
 * What is wrong with a body as the list of ways back, in words, or null when it is the list: JSON with no byte
 * order mark in front, version 1, and for exactly the steps of WAYS_BACK exactly their pages, each once, in
 * any order. Everything that is wrong is said, not only the first thing.
 */
export function waysBackProblem(body: string, marked: boolean): string | null {
  if (marked) return 'the file starts with a byte order mark (the bytes EF BB BF): a program that reads it as JSON is stopped by the mark';
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return `it is not JSON: it begins ${JSON.stringify(body.slice(0, 60))}`;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'the JSON is not an object';
  const { version, steps } = value as { version?: unknown; steps?: unknown };
  const wrong: string[] = [];
  if (version !== PAGES_VERSION) wrong.push(`"version" is ${JSON.stringify(version)}, expected ${PAGES_VERSION}`);
  if (typeof steps !== 'object' || steps === null || Array.isArray(steps)) return [...wrong, 'there is no "steps" object'].join('; ');
  const came = steps as Record<string, unknown>;
  for (const id of Object.keys(WAYS_BACK)) if (!Object.hasOwn(came, id)) wrong.push(`the step "${id}" is missing`);
  for (const [id, ways] of Object.entries(came)) {
    const expected = WAYS_BACK[id];
    if (!Object.hasOwn(WAYS_BACK, id) || expected === undefined) {
      wrong.push(`"${id}" is no step this script knows`);
      continue;
    }
    if (!Array.isArray(ways) || ways.some((way) => typeof way !== 'string')) {
      wrong.push(`"${id}" does not hold a list of paths`);
      continue;
    }
    const paths = ways as string[];
    const extra = paths.filter((path) => !expected.includes(path));
    const missing = expected.filter((path) => !paths.includes(path));
    if (extra.length > 0) wrong.push(`"${id}" lists ${extra.join(', ')}, which this script does not`);
    if (missing.length > 0) wrong.push(`"${id}" does not list ${missing.join(', ')}`);
    if (new Set(paths).size !== paths.length) wrong.push(`"${id}" lists a page twice`);
  }
  return wrong.length === 0 ? null : wrong.join('; ');
}

interface Got {
  status: number;
  headers: Headers;
  /** The body as text: read as UTF-8, with one byte order mark at its start left out. */
  body: string;
  /** Whether the body's bytes began with a byte order mark (EF BB BF), which the text no longer shows. */
  marked: boolean;
}

const AGENT = 'learnbitcoin-practice-live-check';

async function ask(base: string, path: string, init: RequestInit = {}): Promise<Got> {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'User-Agent': AGENT, ...(init.headers as Record<string, string> | undefined) },
    // A redirect is an answer to look at, not one to follow.
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  // The bytes are read once, so that the mark can be looked for, and the text that every check reads is
  // made of them here: read as UTF-8, with one byte order mark at the start left out and a replacement
  // character wherever the bytes are no UTF-8. Only the first mark is left out: a second one behind it
  // is a character of the text, and stays in it.
  const bytes = new Uint8Array(await response.arrayBuffer());
  const marked = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return { status: response.status, headers: response.headers, body: new TextDecoder().decode(bytes), marked };
}

const show = (value: string | null) => (value === null ? 'no such header' : JSON.stringify(value));

/**
 * Runs every check against `base` (an origin, with no slash at its end) and
 * gives the list. Never throws for something the server did: a request that
 * fails is a failed check.
 */
export async function liveCheck(base: string, expect: Expectations): Promise<Check[]> {
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail = ''): void => {
    checks.push({ name, ok, detail: ok ? '' : detail });
  };
  /** One request and the checks on its answer. If the request itself fails, that is the one check. */
  const on = async (label: string, path: string, init: RequestInit | undefined, look: (got: Got) => void): Promise<void> => {
    let got: Got;
    try {
      got = await ask(base, path, init);
    } catch (error) {
      return check(`${label}: an answer`, false, `the request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    look(got);
  };
  const header = (label: string, got: Got, name: string, value: string | null): void => {
    const came = got.headers.get(name);
    if (name === 'strict-transport-security' && value !== null) {
      // The one header that may say more than is expected of it (the top of this file says why).
      const least = maxAgeOf(value);
      const comes = came === null ? null : maxAgeOf(came);
      return check(`${label}: ${name}`, least !== null && comes !== null && comes >= least, `expected ${show(value)} or a longer max-age, got ${show(came)}`);
    }
    check(`${label}: ${name}${value === null ? ' is absent' : ''}`, came === value, `expected ${show(value)}, got ${show(came)}`);
  };
  const isPage = (label: string, got: Got): void => {
    const type = got.headers.get('content-type') ?? '';
    check(`${label}: 200, and it is the app's page`, got.status === 200 && type.startsWith('text/html') && got.body.includes('<div id="app">'), `status ${got.status}, type ${show(type)}`);
  };

  // -- the pages --
  for (const path of PAGES) {
    const label = `GET ${path}`;
    await on(label, path, undefined, (got) => {
      isPage(label, got);
      // What the file gives this path, and nothing of what it gives other paths only.
      for (const [name, value] of expectedHeaders(expect, path)) header(label, got, name, value);
      header(`${label} (the policy, as written in this script)`, got, 'content-security-policy', PAGE_CSP);
      // Said outright, whatever the file says: the home page is the one page a search engine may list,
      // and every other page asked for here is marked. A file that lost a noindex block would otherwise
      // pass, since what is served would agree with it.
      if (path === '/') header('GET / (may be listed)', got, 'x-robots-tag', null);
      else header(`${label} (must not be listed)`, got, 'x-robots-tag', 'noindex');
      // The same for a max-age made shorter in the file: no page may come with a shorter one than the floor.
      header(`${label} (the floor, as written in this script)`, got, 'strict-transport-security', PAGE_STS_FLOOR);
    });
  }
  await on('GET /robots.txt', '/robots.txt', undefined, (got) => {
    const type = got.headers.get('content-type') ?? '';
    check('GET /robots.txt: 200, plain text', got.status === 200 && type.startsWith('text/plain'), `status ${got.status}, type ${show(type)}`);
    check('GET /robots.txt: the text of app/public/robots.txt', got.body.trim() === expect.robots.trim(), `got ${JSON.stringify(got.body.slice(0, 200))}`);
    const lines = got.body.split('\n').map((line) => line.trim());
    check('GET /robots.txt: keeps crawlers out of /api/ and /p/', lines.includes('Disallow: /api/') && lines.includes('Disallow: /p/'), `got ${JSON.stringify(got.body.slice(0, 200))}`);
  });
  // The About page's string table, for a reader without JavaScript. The file itself, not the app's page
  // (a host that has no such file answers every unknown path with the page, as "text/html"): so it must
  // come as plain text, with a charset behind that kind in the header or with none. It must start with
  // the byte order mark, which is what tells a browser that it is UTF-8. And behind the mark it must be
  // the repository's file, character for character.
  const aboutLabel = `GET ${ABOUT_PATH}`;
  await on(aboutLabel, ABOUT_PATH, undefined, (got) => {
    const type = got.headers.get('content-type');
    check(`${aboutLabel}: 200, as ${ABOUT_KIND}`, got.status === 200 && kindOf(type) === ABOUT_KIND, `status ${got.status}, type ${show(type)}`);
    check(
      `${aboutLabel}: starts with a byte order mark`,
      got.marked,
      `no byte order mark (the bytes EF BB BF) before ${JSON.stringify(got.body.slice(0, 40))}: without one a browser may not read the file as UTF-8`,
    );
    const same = got.body === expect.about;
    // Where the two differ, the first place they do is what helps: a missing file shows as the page's first line.
    let at = 0;
    while (at < got.body.length && at < expect.about.length && got.body[at] === expect.about[at]) at += 1;
    check(
      `${aboutLabel}: the text of app/src/strings/about.ts`,
      same,
      `${got.body.length} characters came, ${expect.about.length} were expected; they differ from character ${at}: got ${JSON.stringify(got.body.slice(at, at + 80))}`,
    );
    // It is a file of the app like any other: the headers the file gives its path, and never listed.
    for (const [name, value] of expectedHeaders(expect, ABOUT_PATH)) header(aboutLabel, got, name, value);
    header(`${aboutLabel} (must not be listed)`, got, 'x-robots-tag', 'noindex');
  });
  // The list of ways back, which the main site's deploy reads before it publishes a "Do it" card. The file
  // itself, not the app's page: so it must come as JSON. And it must say what this script says the wallet
  // takes, step by step and page by page (the top of this file says why).
  const pagesLabel = `GET ${PAGES_PATH}`;
  await on(pagesLabel, PAGES_PATH, undefined, (got) => {
    const type = got.headers.get('content-type');
    check(`${pagesLabel}: 200, as ${PAGES_KIND}`, got.status === 200 && kindOf(type) === PAGES_KIND, `status ${got.status}, type ${show(type)}`);
    const problem = waysBackProblem(got.body, got.marked);
    check(`${pagesLabel}: the list of ways back, as written in this script`, problem === null, problem ?? '');
    // It is a file of the app like any other: the headers the file gives its path, and never listed.
    for (const [name, value] of expectedHeaders(expect, PAGES_PATH)) header(pagesLabel, got, name, value);
    header(`${pagesLabel} (must not be listed)`, got, 'x-robots-tag', 'noindex');
  });

  // -- the Worker --
  /** What every answer the Worker writes carries, whatever it says: a refusal and the config alike. */
  const workerHeaders = (label: string, got: Got): void => {
    header(label, got, 'content-type', JSON_TYPE);
    for (const [name, value] of Object.entries(WORKER_HEADERS)) header(label, got, name, value);
    // No page of another site may read the Worker's answers in this phase (SPEC section 10).
    header(label, got, 'access-control-allow-origin', null);
  };
  const workerAnswer = (label: string, got: Got, status: number, error: string): void => {
    let body: unknown = null;
    try {
      body = JSON.parse(got.body);
    } catch {
      // Not JSON: the check below says so.
    }
    const right = got.status === status && typeof body === 'object' && body !== null && (body as { error?: unknown }).error === error;
    check(`${label}: ${status} {"error":"${error}"}`, right, `status ${got.status}, body ${JSON.stringify(got.body.slice(0, 120))}`);
    workerHeaders(label, got);
  };
  /** What two of the answers said, for the check on the pot's counts further down. */
  const seen: { unknown: Got | null; potCounts: boolean | null } = { unknown: null, potCounts: null };
  for (const path of [UNKNOWN_PATH, '/p/no-such-path']) {
    await on(`GET ${path}`, path, undefined, (got) => {
      if (path === UNKNOWN_PATH) seen.unknown = got;
      workerAnswer(`GET ${path}`, got, 404, 'not_found');
    });
  }
  await on('GET /api/config', '/api/config', undefined, (got) => {
    let config: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(got.body);
      if (typeof parsed === 'object' && parsed !== null) config = parsed as Record<string, unknown>;
    } catch {
      // Not JSON: the checks below say so.
    }
    const wrong = Object.entries(CONFIG_KEYS).filter(([key, kind]) => typeof config[key] !== kind).map(([key]) => key);
    check('GET /api/config: 200, with every setting', got.status === 200 && wrong.length === 0, `status ${got.status}; missing or of the wrong kind: ${wrong.join(', ') || 'none'}`);
    // The one answer here that is not a refusal: it has to come with the same headers as the others.
    workerHeaders('GET /api/config', got);
    // Only a settings answer that was read, and says it in so many words, counts as "the counts are off".
    if (got.status === 200 && typeof config.potCounts === 'boolean') seen.potCounts = config.potCounts;
  });
  // The pot's counts, while the settings say that they are off: a path the Worker does not know, answered as
  // any other one is. The same status, the same body, the Worker's headers. (Where the settings say that they
  // are on, or could not be read, nothing is asked: see POT_STATS_PATH.)
  if (seen.potCounts === false) {
    const label = `GET ${POT_STATS_PATH} (the settings say the pot's counts are off)`;
    await on(label, POT_STATS_PATH, undefined, (got) => {
      const unknown = seen.unknown;
      const same = unknown !== null && got.status === unknown.status && got.body === unknown.body;
      const expected = unknown === null ? `GET ${UNKNOWN_PATH} was not answered, so there is nothing to hold it to` : `expected status ${unknown.status}, body ${JSON.stringify(unknown.body.slice(0, 120))}`;
      check(`${label}: answered as GET ${UNKNOWN_PATH} is`, same, `${expected}; got status ${got.status}, body ${JSON.stringify(got.body.slice(0, 120))}`);
      workerHeaders(label, got);
    });
  }
  // A POST that names another site as its sender, and one that names nobody. Neither may be answered.
  await on('POST /api/pot/address from another site', '/api/pot/address', { method: 'POST', headers: { Origin: 'https://elsewhere.example' } }, (got) =>
    workerAnswer('POST /api/pot/address from another site', got, 403, 'forbidden'),
  );
  await on('POST /api/pot/address from no page at all', '/api/pot/address', { method: 'POST' }, (got) =>
    workerAnswer('POST /api/pot/address from no page at all', got, 403, 'forbidden'),
  );

  return checks;
}

/** What the repository says the server must send. */
export function repositoryExpectations(): Expectations {
  return readExpectations(
    readFileSync(new URL('../../app/public/_headers', import.meta.url), 'utf8'),
    readFileSync(new URL('../../app/public/robots.txt', import.meta.url), 'utf8'),
    readFileSync(new URL('../../app/src/strings/about.ts', import.meta.url), 'utf8'),
  );
}

async function main(): Promise<number> {
  const given = process.argv[2];
  let base: URL;
  try {
    base = new URL(given ?? '');
  } catch {
    console.error('usage: node tools/live-check/live-check.ts <base URL>, for example https://practice.learnbitcoin.com');
    return 2;
  }
  const checks = await liveCheck(base.origin, repositoryExpectations());
  for (const each of checks) console.log(each.ok ? `ok    ${each.name}` : `FAIL  ${each.name}: ${each.detail}`);
  const failed = checks.filter((each) => !each.ok).length;
  console.log(failed === 0 ? `all ${checks.length} checks passed for ${base.origin}` : `${failed} of ${checks.length} checks FAILED for ${base.origin}`);
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main());
