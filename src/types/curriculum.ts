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
  jlpt: 'N5' | 'N4' | 'N3';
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
  jlpt: 'N5' | 'N4' | 'N3';
  dataPath: string;
}
