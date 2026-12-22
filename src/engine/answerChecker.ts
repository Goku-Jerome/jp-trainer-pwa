import { toHiragana, toRomaji } from 'wanakana';
import type { PrecomputedLessonCheck } from '../types/precomputed';

const PUNCT_AND_SPACE_RE = /[\s。、！？.,!?'"’”‘“:;()（）「」『』〜~・\-_/]+/g;

export interface AnswerCheckResult {
  status: 'exact' | 'passable' | 'close' | 'incorrect';
  matchedAnswer?: string;
  feedback: string;
}

interface NormalizedAnswer {
  compact: string;
  hiragana: string;
  romaji: string;
}

export function normalizeAnswer(input: string): string {
  return input.trim().replace(PUNCT_AND_SPACE_RE, '').toLowerCase();
}

function normalizeForms(input: string): NormalizedAnswer {
  const compact = normalizeAnswer(input);
  const hiragana = toHiragana(compact).replace(PUNCT_AND_SPACE_RE, '');
  const romaji = toRomaji(compact).replace(PUNCT_AND_SPACE_RE, '').toLowerCase();
  return { compact, hiragana, romaji };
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

function pairSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  let score = diceSimilarity(a, b);
  if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) {
    const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
    if (ratio >= 0.65) {
      score = Math.max(score, 0.72 + 0.25 * ratio);
    }
  }
  return score;
}

export function checkJapaneseAnswer(
  input: string,
  check: PrecomputedLessonCheck,
): AnswerCheckResult {
  const normInput = normalizeForms(input);
  if (!normInput.compact) {
    return {
      status: 'incorrect',
      feedback: 'Type an answer or pick one of the phrasing choices above.',
    };
  }

  const candidateStrings = [
    check.sampleAnswerJp,
    check.sampleAnswerReading ?? '',
    ...(check.acceptableAnswers ?? []),
    ...(check.quickChoices
      ?.filter((c) => c.quality !== 'mistake')
      .flatMap((c) => [c.jp, c.reading ?? '']) ?? []),
  ].filter((s) => s.trim().length > 0);

  let bestScore = 0;
  let bestCandidate: string | undefined;

  for (const raw of candidateStrings) {
    const cand = normalizeForms(raw);
    if (!cand.compact) continue;

    if (
      normInput.compact === cand.compact ||
      (normInput.hiragana && normInput.hiragana === cand.hiragana) ||
      (normInput.romaji && normInput.romaji === cand.romaji)
    ) {
      return {
        status: 'exact',
        matchedAnswer: raw,
        feedback: 'Great! That is a natural, accurate answer.',
      };
    }

    const score = Math.max(
      pairSimilarity(normInput.compact, cand.compact),
      pairSimilarity(normInput.hiragana, cand.hiragana),
      pairSimilarity(normInput.romaji, cand.romaji),
    );
    if (score > bestScore) {
      bestScore = score;
      bestCandidate = raw;
    }
  }

  if (bestScore >= 0.72) {
    return {
      status: 'passable',
      matchedAnswer: bestCandidate,
      feedback:
        'Passable & natural! Your phrasing gets the meaning across cleanly.',
    };
  }

  const keywords = (check.requiredKeywords ?? []).filter(
    (kw) => normalizeAnswer(kw).length > 0,
  );
  let kwHits = 0;
  if (keywords.length > 0) {
    for (const rawKw of keywords) {
      const kw = normalizeForms(rawKw);
      const hit =
        (kw.compact.length > 0 && normInput.compact.includes(kw.compact)) ||
        (kw.hiragana.length > 0 && normInput.hiragana.includes(kw.hiragana)) ||
        (kw.romaji.length > 0 && normInput.romaji.includes(kw.romaji));
      if (hit) {
        kwHits += 1;
      }
    }

    const ratio = kwHits / keywords.length;
    const enoughHits =
      keywords.length <= 2 ? kwHits === keywords.length : kwHits >= 2;
    if (ratio >= 0.75 && enoughHits) {
      return {
        status: 'passable',
        feedback: 'Passable! You used the core grammar pattern accurately.',
      };
    }
  }

  if (bestScore >= 0.5 || kwHits > 0) {
    return {
      status: 'close',
      matchedAnswer: bestCandidate,
      feedback:
        'Close! Check the particles or verb ending and compare with the acceptable variations below.',
    };
  }

  return {
    status: 'incorrect',
    feedback:
      'Not quite — review the acceptable variations and explanation below.',
  };
}
