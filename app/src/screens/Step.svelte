<script lang="ts">
  // One "Do it" step: /do/<id>, /es/do/<id>.
  //
  // A step goes with a chapter of the main site's Journey: something the
  // reader does in their own practice wallet, checked by the page as they
  // go. Its screen says what the step is for, in a sentence or two, and
  // then lists its parts (doit/StepBody.svelte): which are ticked, which one
  // is open, and what to do in it.
  //
  // Those opening sentences begin with what the step's chapter says. A
  // reader whose road began at a rabbit hole of the main site has not read
  // that chapter: for them the opening is the one without that sentence
  // (ledeKey in doit/view.ts).
  //
  // Nobody needs a wallet to read it: the first part of the first step is
  // "make one". The router shows this screen only for one of the six steps
  // of the contract; any other text after /do/ is "not found".
  //
  // The screen stays on the page when the address moves on to another step
  // (a done step offers the next one of its chapter), as the transaction
  // screen does for another transaction. Everything under the heading is
  // made afresh for the new step: what was typed into one step's question
  // has no place in another's.
  //
  // Opening this screen is what starts a step and makes it the one being
  // followed. That is written by the steps themselves when App.svelte tells
  // them which screen is open, before this screen is drawn.

  import Page from '../components/Page.svelte';
  import { useDoit } from '../lib/doit/doit-context.ts';
  import { roadRabbitHole } from '../lib/doit/progress.ts';
  import { stepDef, type StepId } from '../lib/doit/steps.ts';
  import { router } from '../lib/router.svelte.ts';
  import { strings } from '../strings/index.ts';
  import ProgressNotice from './doit/ProgressNotice.svelte';
  import StepBody from './doit/StepBody.svelte';
  import { ledeKey, withChapters } from './doit/view.ts';

  // Asked for here so that a page without the steps fails when it is made, not when a part is opened.
  const doit = useDoit();

  let t = $derived(strings.doit[router.lang]);

  /** The step the address names. The router shows this screen for no other address. */
  let id = $derived<StepId>(router.route.name === 'step' ? router.route.id : 'hold-some');
  let title = $derived(t[stepDef(id).title]);
  /** True for a reader whose road to this step began at a rabbit hole: the note says so, as it does for the link back. */
  let fromRabbitHole = $derived(roadRabbitHole(doit.progress, id) !== null);
</script>

<Page eyebrow={t.name} {title} titleHook="step-title" lede={withChapters(t[ledeKey(id, fromRabbitHole)], router.lang, stepDef(id).chapter)}>
  <!-- Progress that cannot be read or kept is said first: it changes what every part below can do. -->
  <ProgressNotice />
  {#key id}
    <StepBody {id} />
  {/key}
</Page>
