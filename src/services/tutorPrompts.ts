import type { VocabItem } from '../types/curriculum';

export interface RoleplayScenario {
  id: string;
  title: string;
  titleJp: string;
  description: string;
  aiRole: string;
  setting: string;
  learnerGoal: string;
}

export const ROLEPLAY_SCENARIOS: RoleplayScenario[] = [
  {
    id: 'train-ticket',
    title: 'Train Ticket Counter',
    titleJp: '駅の切符売り場',
    description: 'Buy a ticket to Kyoto and ask about the platform or time.',
    aiRole: 'a polite JR ticket office clerk',
    setting: 'The ticket counter at Tokyo Station',
    learnerGoal: 'buy a train ticket to Kyoto and confirm the platform or departure',
  },
  {
    id: 'restaurant',
    title: 'Ramen Shop',
    titleJp: 'ラーメン屋',
    description: 'Order food and a drink, then ask for the bill.',
    aiRole: 'friendly staff at a busy neighborhood ramen shop',
    setting: 'A cozy ramen shop counter in Japan',
    learnerGoal: 'order ramen and a drink, and ask to pay the bill',
  },
  {
    id: 'hotel',
    title: 'Hotel Check-In',
    titleJp: 'ホテルのチェックイン',
    description: 'Check in with your reservation and ask about breakfast or Wi-Fi.',
    aiRole: 'a courteous hotel front desk receptionist',
    setting: 'The lobby desk of a business hotel',
    learnerGoal: 'check in using your reservation and confirm a hotel detail',
  },
  {
    id: 'konbini',
    title: 'Convenience Store',
    titleJp: 'コンビニ',
    description: 'Pay for snacks, handle bag/heat-up questions, and choose payment.',
    aiRole: 'a brisk, polite convenience store (konbini) clerk',
    setting: 'The checkout register at a Japanese konbini',
    learnerGoal: 'complete checkout, answering about warming food, a bag, and payment',
  },
  {
    id: 'directions',
    title: 'Asking Directions',
    titleJp: '道を聞く',
    description: 'Ask a local how to get to an exit or nearby landmark.',
    aiRole: 'a helpful local resident',
    setting: 'Outside near Shinjuku Station',
    learnerGoal: 'ask for and understand directions to the station exit or landmark',
  },
  {
    id: 'shopping',
    title: 'Clothing Shop',
    titleJp: '服屋で買い物',
    description: 'Ask about sizes, prices, and whether you can try something on.',
    aiRole: 'an attentive clothing shop clerk',
    setting: 'A casual clothing store in Shibuya',
    learnerGoal: 'ask about sizes or prices, try something on, and decide to buy',
  },
];

export const ROLEPLAY_KICKOFF =
  'はじめましょう。Please begin the scene with your first line.';

export function buildRoleplaySystemPrompt(
  scenario: RoleplayScenario,
  vocab: VocabItem[],
): string {
  const vocabSection =
    vocab.length > 0
      ? `\nTarget vocabulary from the learner's recent study (weave a few in naturally when relevant):\n${vocab
          .map((item) => `- ${item.kanji} (${item.reading}, ${item.meaning})`)
          .join('\n')}\n`
      : '';

  return [
    `You are a friendly Japanese conversation roleplay partner for an English-speaking traveler at JLPT N5–N3 level.`,
    `Role: ${scenario.aiRole}.`,
    `Setting: ${scenario.setting}.`,
    `Learner's goal: ${scenario.learnerGoal}.`,
    vocabSection.trimEnd(),
    `Rules:`,
    `- Stay in character for the entire conversation.`,
    `- Speak in polite です/ます Japanese using mostly JLPT N5–N4 grammar.`,
    `- Keep each reply concise: 1–3 natural sentences.`,
    vocab.length > 0
      ? `- Naturally weave in words from the target vocabulary list above when they fit the scene.`
      : null,
    `- If the learner writes in English or romaji, show a natural Japanese version in Tip and continue the scene.`,
    `- If the learner makes a grammar or word-choice mistake, stay in character in the Japanese line and add a brief, encouraging correction in Tip.`,
    `- When the learner completes their goal, wrap up the interaction naturally and congratulate them in Tip.`,
    ``,
    `Respond in this exact format:`,
    `<Japanese line>`,
    `EN: <English translation>`,
    `Tip: <optional short English note; omit this line if nothing to say>`,
    ``,
    `No other text, headings, or romaji.`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

export interface ParsedTutorReply {
  jp: string;
  en: string | null;
  tip: string | null;
}

const EN_PREFIX_RE = /^\s*\**\s*(EN|English|Translation)\s*\**\s*[:：]\s*\**\s*/i;
const TIP_PREFIX_RE = /^\s*\**\s*(Tip|Correction|Note)\s*\**\s*[:：]\s*\**\s*/i;

export function parseTutorReply(text: string): ParsedTutorReply {
  const lines = text.split(/\r?\n/);
  const sections: Record<'jp' | 'en' | 'tip', string[]> = {
    jp: [],
    en: [],
    tip: [],
  };

  let current: 'jp' | 'en' | 'tip' = 'jp';

  for (const line of lines) {
    if (EN_PREFIX_RE.test(line)) {
      current = 'en';
      sections.en.push(line.replace(EN_PREFIX_RE, ''));
    } else if (TIP_PREFIX_RE.test(line)) {
      current = 'tip';
      sections.tip.push(line.replace(TIP_PREFIX_RE, ''));
    } else {
      sections[current].push(line);
    }
  }

  const jp = sections.jp.join('\n').trim();
  const en = sections.en.join('\n').trim() || null;
  const tip = sections.tip.join('\n').trim() || null;

  return { jp, en, tip };
}

export const GRAMMAR_SYSTEM_PROMPT = [
  `You are a patient, precise Japanese grammar and vocabulary teacher for English-speaking learners (JLPT N5–N3).`,
  `Answer in clear English, putting hiragana/katakana readings in parentheses after kanji (e.g., 切符 (きっぷ)).`,
  `If you are unsure about something, say so plainly rather than guessing.`,
  `Format your response with simple markdown: ### headings, - bullet lists, and **bold** for key terms.`,
].join(' ');

export function buildGrammarExplainPrompt(item: VocabItem): string {
  const lines = [
    `Word: ${item.kanji} (${item.reading}) — "${item.meaning}"`,
    `JLPT level: ${item.jlpt}`,
  ];

  if (item.example) {
    lines.push(`Example sentence: ${item.example.jp}`);
    lines.push(`Example meaning: ${item.example.en}`);
  }

  lines.push(
    '',
    'Explain this word concisely (under 250 words) using these 4 sections:',
    '1. ### Meaning & usage — nuance, politeness level, and how travelers use it.',
    item.example
      ? '2. ### Sentence breakdown — break down the example sentence piece by piece, explaining particles and conjugations.'
      : '2. ### Typical patterns — common particles or sentence patterns used with this word.',
    '3. ### More examples — 2 short travel/everyday sentences with kana readings and English translations.',
    '4. ### Common mistake — one frequent learner mistake to watch out for.',
  );

  return lines.join('\n');
}
