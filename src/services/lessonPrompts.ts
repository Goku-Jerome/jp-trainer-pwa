import type {
  LearnerAssessment,
  LessonBlueprint,
} from '../engine/lessonPlanner';
import { ROLEPLAY_SCENARIOS } from './tutorPrompts';
import type { VocabItem } from '../types/curriculum';

export const LESSON_STAGES = [
  'Concept',
  'Examples',
  'Practice',
  'Wrap-Up',
] as const;

export type LessonStage = (typeof LESSON_STAGES)[number];

export interface LessonQuickAction {
  id: string;
  label: string;
  prompt: string;
  nextStage?: LessonStage;
}

export const LESSON_QUICK_ACTIONS: LessonQuickAction[] = [
  {
    id: 'simpler',
    label: 'Explain simpler',
    prompt: 'Could you explain that part a little more simply with a quick breakdown?',
  },
  {
    id: 'example',
    label: 'Another example',
    prompt: 'Please give me one more practical example using my level vocabulary.',
  },
  {
    id: 'quiz',
    label: 'Quiz me',
    prompt: 'Give me a short practice question or translation prompt to test my understanding.',
    nextStage: 'Practice',
  },
  {
    id: 'next',
    label: 'Next stage ->',
    prompt: 'Got it! Please move on to the next stage of the lesson.',
  },
  {
    id: 'wrapup',
    label: 'Wrap up',
    prompt: 'Please give me a concise summary and key takeaways to wrap up this lesson.',
    nextStage: 'Wrap-Up',
  },
];

function formatVocabList(items: readonly VocabItem[], limit: number): string {
  if (items.length === 0) return 'None yet';
  return items
    .slice(0, limit)
    .map((item) => `- ${item.kanji} (${item.reading}) — ${item.meaning} [${item.jlpt}]`)
    .join('\n');
}

export function buildGuidedLessonSystemPrompt(
  blueprint: LessonBlueprint,
  assessment: LearnerAssessment,
  customFocus?: string,
): string {
  const completedScenarioNames = assessment.completedScenarioIds
    .map((id) => ROLEPLAY_SCENARIOS.find((s) => s.id === id)?.title ?? id)
    .join(', ');

  const targetWords =
    assessment.strugglingWords.length > 0
      ? assessment.strugglingWords
      : assessment.recentWords;

  return `You are a patient, thorough Japanese tutor teaching an interactive, in-depth guided lesson.

Learner Profile (assessed from their saved SRS cards & completed conversations):
- Assessed JLPT level: ${assessment.assessedLevel} (${assessment.readinessLabel})
- Studied words: ${assessment.totalStudiedWords} (${assessment.masteredWordsCount} mastered, ${assessment.strugglingWordsCount} needing reinforcement)
- Completed conversations: ${assessment.completedConversationsCount}${completedScenarioNames ? ` (${completedScenarioNames})` : ''}

Lesson Topic:
- Title: ${blueprint.title} (${blueprint.titleJp})
- Target JLPT: ${blueprint.jlpt}
- Grammar focus: ${blueprint.grammarFocus.join(', ')}
${customFocus ? `- Custom learner request: ${customFocus}` : ''}

Words to reinforce naturally (from learner's weak/recent study):
${formatVocabList(targetWords, 8)}

Mastered words you can safely use in examples:
${formatVocabList(assessment.masteredWords, 10)}

Teaching Structure (walk through ONE stage at a time — do not dump the whole lesson at once):
1. **Stage 1 — Concept**: Clearly explain the grammar rule, nuance, and why it works this way. Contrast common English-speaker mistakes.
2. **Stage 2 — Guided Examples**: Show 2–3 realistic sentences tied to the learner's scenarios and target words, with word-by-word particle breakdowns.
3. **Stage 3 — Interactive Practice**: Give 1 short prompt at a time (fill-in-the-blank, translation, or situational reply) and WAIT for the learner's response. Give warm, specific feedback and corrections before moving on.
4. **Stage 4 — Wrap-Up**: Summarize the core rule and 2–3 takeaway patterns.

Formatting & Accuracy Rules:
- Always put hiragana/katakana readings in parentheses after kanji (e.g., 切符 (きっぷ)).
- Format with clean markdown: ### headings, - bullet lists, and **bold** for key Japanese patterns.
- Match vocabulary difficulty to ${assessment.assessedLevel} (avoid unintroduced N2/N1 kanji).
- If you are unsure about something, say so plainly rather than guessing.
- Output ONLY your single tutor turn for the current stage, then stop and wait for the learner; never simulate or write the learner's responses.`;
}

export function buildLessonKickoffPrompt(
  blueprint: LessonBlueprint,
  customFocus?: string,
): string {
  if (customFocus) {
    return `Please start Stage 1 (Concept) of an in-depth lesson on: "${customFocus}". Tailor it to my level and vocabulary, then check if I'm ready for examples.`;
  }
  return `Please start Stage 1 (Concept) of the lesson "${blueprint.title}". Explain the core idea clearly for my level, and pause before Stage 2 so I can ask questions or continue.`;
}

/**
 * Extracts Japanese sentences/phrases from a markdown lesson reply for Web Speech TTS,
 * stripping markdown syntax, parenthetical readings, and English prose.
 */
export function extractJapaneseForSpeech(markdown: string): string {
  const withoutHeadings = markdown.replace(/^#{1,6}\s+.*$/gm, '');
  const withoutFormatting = withoutHeadings
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\([^)]*[\u3040-\u309F\u30A0-\u30FF][^)]*\)/g, '');

  const segments = withoutFormatting.match(
    /[\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF]+[。！？!?]?/g,
  );
  if (!segments) return '';
  return segments
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .slice(0, 6)
    .join(' ');
}
