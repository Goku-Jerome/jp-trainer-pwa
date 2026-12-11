export type JlptLevel = 'N5' | 'N4' | 'N3';

export interface RubySegment {
  text: string;
  reading?: string; // Furigana (hiragana) if text contains kanji
}

export interface VocabExample {
  jp: string;
  segments: RubySegment[];
  en: string;
  tokens: string[];
}

export interface VocabItem {
  id: string;
  deckId: string;
  kanji: string;
  reading: string;
  segments: RubySegment[];
  meaning: string;
  acceptedAnswers: string[];
  jlpt: JlptLevel;
  tags: string[];
  example?: VocabExample;
  audioFile?: string;
}

export type FuriganaMode = 'always' | 'on-error' | 'never';

export type DrillMode = 'multiple-choice' | 'kana-typing' | 'sentence-builder';

export interface DeckInfo {
  id: string;
  title: string;
  subtitle: string;
  jlpt: JlptLevel;
  dataPath: string;
}

export interface AdaptiveEvent {
  type: 'fast-track' | 'level-up' | 'step-down' | 'sneak-in-missed';
  fromLevel: JlptLevel;
  toLevel: JlptLevel;
  skippedCount: number;
  at: string;
}

export interface AdaptiveProfile {
  enabled: boolean;
  currentLevel: JlptLevel;
  consecutiveEasy: number;
  consecutiveStruggle: number;
  skippedItemIds: string[];
  reviewsSinceSneakIn: number;
  fastTrackCount: number;
  lastEvent: AdaptiveEvent | null;
}

export interface SessionQueueItem {
  item: VocabItem;
  isDue: boolean;
  isSneakIn: boolean;
}

export type CardSource =
  | 'daily'
  | 'past-unmastered'
  | 'mastered'
  | 'spot-check'
  | 'future';

export interface DailyCohort {
  date: string; // local YYYY-MM-DD
  itemIds: string[];
}

export interface StarChangeResult {
  previousStars: number;
  nextStars: number;
  delta: -1 | 1 | 2;
  isQuick: boolean;
  justMastered: boolean;
  isMastered: boolean;
}

export interface RepoUpdateSettings {
  enabled: boolean;
  repo: string;
  branch: string;
  lastCheckedAt: string | null;
  lastUpdatedAt: string | null;
  lastKnownCommitSha?: string | null;
  deckShas: Record<string, string>;
}

export interface SampleConversationTurn {
  speaker: 'local' | 'traveler';
  speakerLabel: string;
  jp: string;
  reading: string;
  romaji: string;
  en: string;
  note?: string;
}

export interface SampleConversationPhrase {
  jp: string;
  reading: string;
  romaji: string;
  en: string;
}

export interface SampleConversation {
  id: string;
  title: string;
  titleJp: string;
  jlpt: JlptLevel;
  category: string;
  setting: string;
  description: string;
  model: string;
  generatedAt: string;
  turns: SampleConversationTurn[];
  keyPhrases: SampleConversationPhrase[];
  culturalTip: string;
}

export interface SampleConversationDataset {
  version: number;
  updatedAt: string;
  conversations: SampleConversation[];
}
