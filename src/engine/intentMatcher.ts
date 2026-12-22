import { toHiragana, toRomaji } from 'wanakana';
import type { TreeChoice } from '../types/precomputed';

export interface IntentCandidateScore {
  choice: TreeChoice;
  score: number;
}

export interface IntentMatchResult {
  matchedChoice: TreeChoice | null;
  score: number;
  runnerUpScore: number;
  rankedChoices: IntentCandidateScore[];
}

const PUNCT_AND_SPACE_RE = /[\s。、！？.,!?'"’”‘“:;()（）「」『』〜~・\-_/]+/g;
const SPACE_NORM_RE = /\s+/g;
const PUNCT_KEEP_SPACE_RE = /[。、！？.,!?'"’”‘“:;()（）「」『』〜~・\-_/]+/g;

interface NormalizedForms {
  compact: string;
  hiragana: string;
  romajiCompact: string;
  words: string[];
}

function normalizeText(raw: string): NormalizedForms {
  const trimmed = raw.trim();
  const compact = trimmed.replace(PUNCT_AND_SPACE_RE, '').toLowerCase();
  const spacedLower = trimmed
    .replace(PUNCT_KEEP_SPACE_RE, ' ')
    .replace(SPACE_NORM_RE, ' ')
    .trim()
    .toLowerCase();

  // Convert katakana/romaji to hiragana for kana-level comparison
  const hiragana = toHiragana(compact).replace(PUNCT_AND_SPACE_RE, '');
  const romajiSpaced = toRomaji(spacedLower)
    .replace(PUNCT_KEEP_SPACE_RE, ' ')
    .replace(SPACE_NORM_RE, ' ')
    .trim()
    .toLowerCase();
  const romajiCompact = romajiSpaced.replace(SPACE_NORM_RE, '');

  const words = Array.from(
    new Set(
      [...spacedLower.split(' '), ...romajiSpaced.split(' ')].filter(
        (w) => w.length >= 2,
      ),
    ),
  );

  return {
    compact,
    hiragana,
    romajiCompact,
    words,
  };
}

function bigrams(text: string): string[] {
  if (text.length < 2) {
    return text ? [text] : [];
  }
  const grams: string[] = [];
  for (let i = 0; i < text.length - 1; i += 1) {
    grams.push(text.slice(i, i + 2));
  }
  return grams;
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;

  const gramsA = bigrams(a);
  const gramsB = bigrams(b);
  if (gramsA.length === 0 || gramsB.length === 0) return 0;

  const counts = new Map<string, number>();
  for (const g of gramsA) {
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }

  let matches = 0;
  for (const g of gramsB) {
    const count = counts.get(g) ?? 0;
    if (count > 0) {
      matches += 1;
      counts.set(g, count - 1);
    }
  }

  return (2 * matches) / (gramsA.length + gramsB.length);
}

function scorePhraseSimilarity(
  input: NormalizedForms,
  candidateRaw: string,
): number {
  const cand = normalizeText(candidateRaw);
  if (!cand.compact) return 0;

  if (
    input.compact === cand.compact ||
    (input.hiragana && input.hiragana === cand.hiragana) ||
    (input.romajiCompact && input.romajiCompact === cand.romajiCompact)
  ) {
    return 1;
  }

  let best = Math.max(
    diceSimilarity(input.compact, cand.compact),
    diceSimilarity(input.hiragana, cand.hiragana),
    diceSimilarity(input.romajiCompact, cand.romajiCompact),
  );

  // Containment boost when the user types a core phrase or vice versa
  const pairs: Array<[string, string]> = [
    [input.compact, cand.compact],
    [input.hiragana, cand.hiragana],
    [input.romajiCompact, cand.romajiCompact],
  ];
  for (const [a, b] of pairs) {
    if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) {
      const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
      best = Math.max(best, 0.55 + 0.4 * ratio);
    }
  }

  return best;
}

function scoreKeywordHits(
  input: NormalizedForms,
  keywords: string[],
  distinctivenessMap: ReadonlyMap<string, number>,
): number {
  if (keywords.length === 0) return 0;

  let totalWeight = 0;
  let matchedWeight = 0;

  for (const rawKw of keywords) {
    const kw = normalizeText(rawKw);
    if (!kw.compact) continue;

    const weight = distinctivenessMap.get(kw.compact) ?? 1;
    totalWeight += weight;

    const hit =
      (kw.compact.length >= 2 && input.compact.includes(kw.compact)) ||
      (kw.hiragana.length >= 2 && input.hiragana.includes(kw.hiragana)) ||
      (kw.romajiCompact.length >= 2 &&
        input.romajiCompact.includes(kw.romajiCompact)) ||
      kw.words.some((w) => input.words.includes(w));

    if (hit) {
      matchedWeight += weight;
    }
  }

  return totalWeight > 0 ? matchedWeight / totalWeight : 0;
}

export function matchUserIntent(
  inputText: string,
  choices: TreeChoice[],
  threshold: number = 0.42,
): IntentMatchResult {
  const trimmed = inputText.trim();
  if (!trimmed || choices.length === 0) {
    return {
      matchedChoice: null,
      score: 0,
      runnerUpScore: 0,
      rankedChoices: choices.map((choice) => ({ choice, score: 0 })),
    };
  }

  const input = normalizeText(trimmed);
  if (!input.compact && !input.hiragana && !input.romajiCompact) {
    return {
      matchedChoice: null,
      score: 0,
      runnerUpScore: 0,
      rankedChoices: choices.map((choice) => ({ choice, score: 0 })),
    };
  }

  // Weight keywords that appear in fewer sibling choices higher
  const kwPresenceCount = new Map<string, number>();
  for (const ch of choices) {
    const uniqueKws = new Set(
      (ch.keywords ?? []).map((k) => normalizeText(k).compact).filter(Boolean),
    );
    for (const kw of uniqueKws) {
      kwPresenceCount.set(kw, (kwPresenceCount.get(kw) ?? 0) + 1);
    }
  }
  const distinctivenessMap = new Map<string, number>();
  for (const [kw, count] of kwPresenceCount.entries()) {
    distinctivenessMap.set(kw, count <= 1 ? 1.5 : 1 / count);
  }

  const scored: IntentCandidateScore[] = choices.map((choice) => {
    const phrases = [
      choice.labelJp,
      choice.labelReading ?? '',
      choice.labelEn,
      ...(choice.intentPhrases ?? []),
    ].filter((p) => p.trim().length > 0);

    let bestPhraseScore = 0;
    for (const phrase of phrases) {
      const s = scorePhraseSimilarity(input, phrase);
      if (s > bestPhraseScore) {
        bestPhraseScore = s;
      }
    }

    const kwScore = scoreKeywordHits(
      input,
      choice.keywords ?? [],
      distinctivenessMap,
    );

    const combined =
      bestPhraseScore >= 0.92
        ? bestPhraseScore
        : Math.min(1, bestPhraseScore * 0.65 + kwScore * 0.45);

    return {
      choice,
      score: Number(combined.toFixed(4)),
    };
  });

  scored.sort((a, b) => b.score - a.score);

  const top = scored[0];
  const runnerUp = scored[1];
  const topScore = top?.score ?? 0;
  const runnerUpScore = runnerUp?.score ?? 0;

  const bothValid =
    top !== undefined &&
    runnerUp !== undefined &&
    top.choice.quality !== 'mistake' &&
    runnerUp.choice.quality !== 'mistake';

  const isClearMatch =
    top !== undefined &&
    topScore >= threshold &&
    (scored.length === 1 ||
      topScore >= 0.78 ||
      bothValid ||
      topScore - runnerUpScore >= 0.05);

  return {
    matchedChoice: isClearMatch ? top.choice : null,
    score: topScore,
    runnerUpScore,
    rankedChoices: scored,
  };
}
