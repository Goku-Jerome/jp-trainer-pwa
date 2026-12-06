import {
  createEmptyCard,
  fsrs,
  Rating,
  type Card,
  type Grade,
} from 'ts-fsrs';

const scheduler = fsrs();

export { Rating };
export type { Card, Grade };

export function hydrateFsrsCard(raw: Card): Card {
  return {
    ...raw,
    due: raw.due instanceof Date ? raw.due : new Date(raw.due),
    last_review: raw.last_review
      ? raw.last_review instanceof Date
        ? raw.last_review
        : new Date(raw.last_review)
      : undefined,
  };
}

export function createInitialCard(now: Date = new Date()): Card {
  return createEmptyCard(now);
}

export function scheduleCard(
  existingCard: Card | undefined,
  rating: Grade,
  now: Date = new Date(),
): { card: Card; due: Date } {
  const baseCard = existingCard ? hydrateFsrsCard(existingCard) : createInitialCard(now);
  const outcome = scheduler.next(baseCard, now, rating);
  return {
    card: outcome.card,
    due: outcome.card.due,
  };
}

function formatInterval(from: Date, to: Date): string {
  const diffMs = Math.max(0, to.getTime() - from.getTime());
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo`;
  const years = Math.round(days / 365);
  return `${years}y`;
}

export function previewIntervals(
  existingCard: Card | undefined,
  now: Date = new Date(),
): Record<Grade, string> {
  const baseCard = existingCard ? hydrateFsrsCard(existingCard) : createInitialCard(now);
  const outcomes = scheduler.repeat(baseCard, now);
  return {
    [Rating.Again]: formatInterval(now, outcomes[Rating.Again].card.due),
    [Rating.Hard]: formatInterval(now, outcomes[Rating.Hard].card.due),
    [Rating.Good]: formatInterval(now, outcomes[Rating.Good].card.due),
    [Rating.Easy]: formatInterval(now, outcomes[Rating.Easy].card.due),
  };
}
