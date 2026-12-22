import type { JlptLevel } from './curriculum';

export type PrecomputedSource = 'seed' | 'ollama';

export type ChoiceQuality = 'natural' | 'alternative' | 'mistake';

export interface TreeChoice {
  id: string;
  intent: string;
  quality: ChoiceQuality;
  labelJp: string;
  labelReading?: string;
  labelEn: string;
  intentPhrases: string[];
  keywords: string[];
  nextNodeId: string;
  intentEnriched?: boolean;
}

export interface TreeNode {
  id: string;
  depth: number;
  jp: string;
  en: string;
  tip?: string | null;
  isTerminal: boolean;
  choices: TreeChoice[];
  source?: PrecomputedSource;
}

export interface BranchingTree {
  id: string;
  scenarioId: string;
  jlpt: JlptLevel;
  title: string;
  titleJp: string;
  description: string;
  rootNodeId: string;
  nodes: Record<string, TreeNode>;
  model: string;
  reviewModel?: string | null;
  generatedAt: string;
  source: PrecomputedSource;
}

export interface BranchingTreesDataset {
  version: 1;
  updatedAt: string;
  trees: BranchingTree[];
}

export interface SampleDialogueTurn {
  speaker: 'partner' | 'learner';
  jp: string;
  reading: string;
  en: string;
  note?: string | null;
}

export interface SampleVocabNote {
  jp: string;
  reading: string;
  en: string;
}

export interface SampleDialogue {
  id: string;
  scenarioId: string;
  jlpt: JlptLevel;
  variationIndex: number;
  title: string;
  titleJp: string;
  summary: string;
  keyVocab: SampleVocabNote[];
  turns: SampleDialogueTurn[];
  model: string;
  reviewModel?: string | null;
  generatedAt: string;
  source: PrecomputedSource;
}

export interface SampleDialoguesDataset {
  version: 1;
  updatedAt: string;
  dialogues: SampleDialogue[];
}

export interface PrecomputedGrammarEntry {
  itemId: string;
  markdown: string;
  model: string;
  reviewModel?: string | null;
  generatedAt: string;
  source: PrecomputedSource;
}

export interface PrecomputedGrammarDeck {
  version: 1;
  deckId: string;
  updatedAt: string;
  entries: Record<string, PrecomputedGrammarEntry>;
}

export interface PrecomputedLessonExample {
  jp: string;
  reading: string;
  en: string;
  note?: string | null;
}

export interface PrecomputedLessonChoice {
  jp: string;
  reading?: string;
  en?: string;
  quality: 'natural' | 'passable' | 'mistake';
  feedback?: string;
}

export interface PrecomputedLessonCheck {
  prompt: string;
  hint?: string | null;
  sampleAnswerJp: string;
  sampleAnswerReading?: string;
  sampleAnswerEn: string;
  explanation: string;
  acceptableAnswers?: string[];
  requiredKeywords?: string[];
  quickChoices?: PrecomputedLessonChoice[];
}

export interface PrecomputedLessonStep {
  id: string;
  title: string;
  kind: 'concept' | 'examples' | 'practice' | 'summary';
  markdown: string;
  examples?: PrecomputedLessonExample[];
  check?: PrecomputedLessonCheck | null;
}

export interface PrecomputedLesson {
  id: string;
  topicId: string;
  jlpt: JlptLevel;
  title: string;
  titleJp?: string;
  summary: string;
  grammarFocus: string[];
  relatedScenarioIds: string[];
  estimatedMinutes: number;
  steps: PrecomputedLessonStep[];
  model: string;
  reviewModel?: string | null;
  generatedAt: string;
  source: PrecomputedSource;
}

export interface PrecomputedLessonsDataset {
  version: 1;
  updatedAt: string;
  lessons: PrecomputedLesson[];
}

export interface PrecomputedManifest {
  version: 1;
  updatedAt: string;
  modelsUsed: string[];
  counts: {
    trees: number;
    treeNodes: number;
    enrichedChoices: number;
    sampleDialogues: number;
    lessons?: number;
    grammarByDeck: Record<string, number>;
  };
}
