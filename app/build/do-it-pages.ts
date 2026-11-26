// The list of ways back, as the wallet publishes it: /do-it-pages.json.
//
// A "Do it" card on the main site opens a step here with the address of its
// own page ("?from=<path>"). The wallet leads the reader back to that page
// only when its own table lists the page for the step, character for
// character (validFrom in src/lib/doit/progress.ts). A card on a page the
// wallet does not list would open its step with the words for a reader of
// the step's chapter, and lead the reader "back" to that chapter: a page
// they never opened. So the main site has to know what the wallet takes
// before it shows a card, and it must not go by a copy that can drift.
//
// This file makes that list: for each step, every value of "from" that the
// wallet accepts, and no other. It is made at each build from the table the
// app itself reads (waysBack in src/lib/doit/steps.ts), and is never kept
// as a second copy in the repository. The main site's deploy reads it from
// the live wallet, and stops when a card it is about to publish names a
// page that the list lacks (scripts/check-do-it-live.mjs in the main
// site's repository).
//
// The shape is an agreement between the two repositories. A change to it is
// a change to both, and to "version":
//
//   { "version": 1,
//     "steps": { "<step>": ["<path>", "<path>"], "<step>": [...] } }
//
// "steps" holds each of the six steps, in the contract's order. For a step,
// the two pages of its chapter come first, then the pages of the rabbit
// holes that hold its card. The order inside a list carries no meaning to a
// reader of the file, and whatever stands beside "steps" is ignored.
//
// It holds nothing private. Every path in it is in the app's own script
// already, and nothing of a reader or of a wallet is part of it.
//
// It is plain JSON in ASCII, two spaces deep, with a line break at its end
// and no byte order mark in front: a mark would stop a program from reading
// the file as JSON, and no character in it needs one.
//
// The dist guard (scripts/check-dist.mjs) fails a build without the file,
// or with other bytes in it than this file gives. test/doit-pages.test.ts
// holds the list against validFrom(), both ways.

import { STEPS, type StepId } from '@learnbitcoin/practice-contract';
import type { Plugin } from 'vite';
import { waysBack } from '../src/lib/doit/steps.ts';

/** The name the list is published under: /do-it-pages.json. */
export const PAGES_FILE = 'do-it-pages.json';

/** The version of the file's shape. */
export const PAGES_VERSION = 1;

/** The list as data: the version of its shape, and for each step the ways back the wallet takes. */
export interface PagesList {
  version: typeof PAGES_VERSION;
  steps: Record<StepId, string[]>;
}

/** The list, made from the table: each step of the contract, in its order, with every way back there is for it. */
export function pagesList(): PagesList {
  const steps: Partial<Record<StepId, string[]>> = {};
  for (const id of STEPS) steps[id] = waysBack(id);
  return { version: PAGES_VERSION, steps: steps as Record<StepId, string[]> };
}

/** The file's text: the list as JSON, two spaces deep, with a line break at its end. */
export function pagesFileText(): string {
  return `${JSON.stringify(pagesList(), null, 2)}\n`;
}

/** Ships the list with the build, as do-it-pages.json at the top of the site. */
export function doItPages(): Plugin {
  return {
    name: 'practice-do-it-pages',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: PAGES_FILE, source: pagesFileText() });
    },
  };
}
