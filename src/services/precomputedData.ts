import { resolveBundledAssetUrl } from '../engine/sessionManager';
import type {
  BranchingTree,
  BranchingTreesDataset,
  PrecomputedGrammarDeck,
  PrecomputedGrammarEntry,
  PrecomputedLesson,
  PrecomputedLessonsDataset,
  PrecomputedManifest,
  SampleDialogue,
  SampleDialoguesDataset,
} from '../types/precomputed';

let manifestPromise: Promise<PrecomputedManifest | null> | null = null;
let treesPromise: Promise<BranchingTree[]> | null = null;
let samplesPromise: Promise<SampleDialogue[]> | null = null;
let lessonsPromise: Promise<PrecomputedLesson[]> | null = null;
const grammarDeckPromises = new Map<
  string,
  Promise<Record<string, PrecomputedGrammarEntry>>
>();

async function fetchJsonSafe<T>(relativePath: string): Promise<T | null> {
  try {
    const response = await fetch(resolveBundledAssetUrl(relativePath));
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export function loadPrecomputedManifest(): Promise<PrecomputedManifest | null> {
  if (!manifestPromise) {
    manifestPromise = fetchJsonSafe<PrecomputedManifest>(
      'data/precomputed/manifest.json',
    );
  }
  return manifestPromise;
}

export function loadBranchingTrees(): Promise<BranchingTree[]> {
  if (!treesPromise) {
    treesPromise = fetchJsonSafe<BranchingTreesDataset>(
      'data/precomputed/branching_trees.json',
    ).then((data) => (Array.isArray(data?.trees) ? data.trees : []));
  }
  return treesPromise;
}

export function loadSampleDialogues(): Promise<SampleDialogue[]> {
  if (!samplesPromise) {
    samplesPromise = fetchJsonSafe<SampleDialoguesDataset>(
      'data/precomputed/sample_dialogues.json',
    ).then((data) => (Array.isArray(data?.dialogues) ? data.dialogues : []));
  }
  return samplesPromise;
}

/**
 * Loads optional future precomputed lessons from `public/data/precomputed/lessons.json`.
 * Returns `[]` cleanly when no precomputed lessons bundle is present yet.
 */
export function loadPrecomputedLessons(): Promise<PrecomputedLesson[]> {
  if (!lessonsPromise) {
    lessonsPromise = fetchJsonSafe<PrecomputedLessonsDataset>(
      'data/precomputed/lessons.json',
    ).then((data) => (Array.isArray(data?.lessons) ? data.lessons : []));
  }
  return lessonsPromise;
}

export function loadGrammarDeck(
  deckId: string,
): Promise<Record<string, PrecomputedGrammarEntry>> {
  const safeDeckId = deckId.trim();
  if (!safeDeckId) {
    return Promise.resolve({});
  }

  let promise = grammarDeckPromises.get(safeDeckId);
  if (!promise) {
    promise = fetchJsonSafe<PrecomputedGrammarDeck>(
      `data/precomputed/grammar_${encodeURIComponent(safeDeckId)}.json`,
    ).then((data) =>
      data && typeof data.entries === 'object' && data.entries !== null
        ? data.entries
        : {},
    );
    grammarDeckPromises.set(safeDeckId, promise);
  }
  return promise;
}

export async function getPrecomputedGrammar(
  deckId: string,
  itemId: string,
): Promise<PrecomputedGrammarEntry | null> {
  const entries = await loadGrammarDeck(deckId);
  return entries[itemId] ?? null;
}
