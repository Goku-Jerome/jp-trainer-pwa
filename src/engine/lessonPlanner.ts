import type {
  CardStateRecord,
  CompletedConversationRecord,
  CompletedLessonRecord,
  ReviewLogRecord,
} from '../db/database';
import { getCardStars } from './masteryEngine';
import {
  ROLEPLAY_SCENARIOS,
  type RoleplayScenario,
} from '../services/tutorPrompts';
import type {
  AdaptiveProfile,
  JlptLevel,
  VocabItem,
} from '../types/curriculum';
import type { PrecomputedLesson } from '../types/precomputed';

export interface LessonBlueprint {
  id: string;
  topicId: string;
  jlpt: JlptLevel;
  title: string;
  titleJp: string;
  summary: string;
  grammarFocus: string[];
  relatedScenarioIds: string[];
  estimatedMinutes: number;
  targetTags: string[];
}

export const LESSON_BLUEPRINTS: LessonBlueprint[] = [
  // N5
  {
    id: 'lesson-n5-particles-core',
    topicId: 'n5-particles-core',
    jlpt: 'N5',
    title: 'Core Sentence Glue: は, が, を, の',
    titleJp: '助詞の基本（は・が・を・の）',
    summary:
      'Master topic vs. subject, direct objects, and possession so your basic sentences sound natural instead of choppy.',
    grammarFocus: ['は vs が', 'を (direct object)', 'の (possession/noun link)'],
    relatedScenarioIds: ['restaurant', 'shopping'],
    estimatedMinutes: 12,
    targetTags: ['noun', 'food', 'shopping', 'basic', 'particle'],
  },
  {
    id: 'lesson-n5-places-movement',
    topicId: 'n5-places-movement',
    jlpt: 'N5',
    title: 'Places & Movement: に, で, へ, から, まで',
    titleJp: '場所と移動（に・で・へ・から・まで）',
    summary:
      'Stop mixing up に and で when talking about destinations, locations of action, and transit routes.',
    grammarFocus: ['に (destination/existence)', 'で (action location/means)', 'から〜まで'],
    relatedScenarioIds: ['train-ticket', 'directions'],
    estimatedMinutes: 12,
    targetTags: ['travel', 'station', 'direction', 'train', 'transport'],
  },
  {
    id: 'lesson-n5-polite-requests',
    topicId: 'n5-polite-requests',
    jlpt: 'N5',
    title: 'Polite Requests & Ordering: 〜をください / 〜お願いします',
    titleJp: '丁寧なお願いと注文',
    summary:
      'Handle counters, restaurants, and konbini checkouts smoothly with natural requests, numbers, and 〜ませんか.',
    grammarFocus: ['〜をください', '〜をお願いします', '〜ませんか', 'counters'],
    relatedScenarioIds: ['konbini', 'restaurant', 'train-ticket'],
    estimatedMinutes: 15,
    targetTags: ['request', 'order', 'konbini', 'food', 'ticket'],
  },
  {
    id: 'lesson-n5-adjectives-tense',
    topicId: 'n5-adjectives-tense',
    jlpt: 'N5',
    title: 'Describing Things: い & な Adjectives + Past/Negative',
    titleJp: '形容詞と過去・否定',
    summary:
      'Describe prices, sizes, rooms, and tastes accurately across present, negative, and past polite forms.',
    grammarFocus: ['い-adj (〜くない / 〜かった)', 'な-adj (〜じゃない / 〜でした)', '〜どうですか'],
    relatedScenarioIds: ['shopping', 'hotel'],
    estimatedMinutes: 14,
    targetTags: ['adjective', 'shopping', 'hotel', 'size', 'price'],
  },

  // N4
  {
    id: 'lesson-n4-te-form-flow',
    topicId: 'n4-te-form-flow',
    jlpt: 'N4',
    title: 'て-Form Power Pack: Requests, Permission & Chaining',
    titleJp: 'て形（〜てください・〜てもいいですか）',
    summary:
      'Unlock polite requests, asking permission at hotels/shops, and linking multiple actions in sequence.',
    grammarFocus: ['〜てください', '〜てもいいですか', '〜てはいけません', 'verb て + verb'],
    relatedScenarioIds: ['hotel', 'shopping', 'directions'],
    estimatedMinutes: 15,
    targetTags: ['hotel', 'request', 'permission', 'verb', 'travel'],
  },
  {
    id: 'lesson-n4-desires-plans',
    topicId: 'n4-desires-plans',
    jlpt: 'N4',
    title: 'Expressing Plans & Wants: 〜たい, 〜つもり, 〜てみる',
    titleJp: '希望・予定（〜たい・〜つもり・〜てみる）',
    summary:
      'Talk about what you want to do, your travel itinerary, and trying things out politely.',
    grammarFocus: ['〜たいです', '〜つもりです', '〜てみます', '〜と思います'],
    relatedScenarioIds: ['shopping', 'restaurant', 'train-ticket'],
    estimatedMinutes: 14,
    targetTags: ['plan', 'want', 'shopping', 'food', 'travel'],
  },
  {
    id: 'lesson-n4-reasons-comparisons',
    topicId: 'n4-reasons-comparisons',
    jlpt: 'N4',
    title: 'Explaining Reasons & Comparing Options: から / ので / ほうが',
    titleJp: '理由と比較（から・ので・ほうが）',
    summary:
      'Give natural reasons for changes or preferences and compare trains, rooms, or menu items.',
    grammarFocus: ['〜から vs 〜ので', 'AよりBのほうが', '〜ことができます'],
    relatedScenarioIds: ['train-ticket', 'hotel', 'shopping'],
    estimatedMinutes: 15,
    targetTags: ['reason', 'compare', 'ticket', 'hotel', 'time'],
  },
  {
    id: 'lesson-n4-potential-problems',
    topicId: 'n4-potential-problems',
    jlpt: 'N4',
    title: 'Problem-Solving & Giving/Receiving: られる, 〜てくれますか',
    titleJp: '可能形と授受表現',
    summary:
      'Ask what is possible, handle minor travel hiccups, and ask staff for help politely.',
    grammarFocus: ['potential form', '〜ていただけますか / 〜てくれますか', '〜てしまいました'],
    relatedScenarioIds: ['hotel', 'directions', 'train-ticket'],
    estimatedMinutes: 16,
    targetTags: ['help', 'problem', 'hotel', 'station', 'polite'],
  },

  // N3
  {
    id: 'lesson-n3-conditionals',
    topicId: 'n3-conditionals',
    jlpt: 'N3',
    title: 'Conditionals in Real Life: 〜たら, 〜ば, 〜なら, 〜と',
    titleJp: '条件表現（たら・ば・なら・と）',
    summary:
      'Pick the right conditional for giving directions, asking about refunds, and responding to staff.',
    grammarFocus: ['〜たら (if/when)', '〜なら (contextual if)', '〜ば', '〜と (natural result)'],
    relatedScenarioIds: ['directions', 'train-ticket', 'shopping'],
    estimatedMinutes: 18,
    targetTags: ['condition', 'directions', 'ticket', 'refund', 'travel'],
  },
  {
    id: 'lesson-n3-nuance-softening',
    topicId: 'n3-nuance-softening',
    jlpt: 'N3',
    title: 'Softening & Nuance: 〜のですが, 〜ようです, 〜わけ',
    titleJp: '前置きとニュアンス（のですが・よう・わけ）',
    summary:
      'Sound genuinely fluent by framing requests with 〜のですが and expressing inference or reasons smoothly.',
    grammarFocus: ['〜のですが / 〜んですが', '〜ようです / 〜みたい', '〜わけにはいかない'],
    relatedScenarioIds: ['hotel', 'train-ticket', 'restaurant'],
    estimatedMinutes: 18,
    targetTags: ['polite', 'nuance', 'hotel', 'request', 'conversation'],
  },
  {
    id: 'lesson-n3-passive-causative',
    topicId: 'n3-passive-causative',
    jlpt: 'N3',
    title: 'Passive & Causative-Passive: 〜られる / 〜させられる',
    titleJp: '受身と使役受身',
    summary:
      'Understand announcements, explain inconveniences (missed trains, crowded lines), and ask permission with 〜させてください.',
    grammarFocus: ['passive 〜られる', 'causative 〜させる', '〜させていただけますか'],
    relatedScenarioIds: ['train-ticket', 'hotel', 'konbini'],
    estimatedMinutes: 18,
    targetTags: ['train', 'hotel', 'polite', 'formal'],
  },
  {
    id: 'lesson-n3-keigo-service',
    topicId: 'n3-keigo-service',
    jlpt: 'N3',
    title: 'Service Keigo Decoder: 尊敬語 & 謙譲語 in Shops & Hotels',
    titleJp: '敬語の実践（お店・ホテル・駅）',
    summary:
      'Decode what clerks and receptionists say to you (いらっしゃいますか, お預かりします) and reply naturally.',
    grammarFocus: ['お/ご〜になります', 'お/ご〜します', 'ございません / よろしいでしょうか'],
    relatedScenarioIds: ['hotel', 'konbini', 'shopping', 'train-ticket'],
    estimatedMinutes: 16,
    targetTags: ['keigo', 'hotel', 'konbini', 'shopping', 'polite'],
  },
  // Additional N5
  {
    id: 'lesson-n5-numbers-time-money',
    topicId: 'n5-numbers-time-money',
    jlpt: 'N5',
    title: 'Numbers, Time & Money: 〜時, 〜分, 〜円, 〜階',
    titleJp: '数字・時間・お金',
    summary:
      'Read prices, check train departure times, and understand floor numbers quickly without hesitation.',
    grammarFocus: ['〜時〜分', '〜円 (hundreds/thousands)', '〜階 / 〜番線'],
    relatedScenarioIds: ['shopping', 'train-ticket', 'konbini'],
    estimatedMinutes: 12,
    targetTags: ['number', 'time', 'money', 'price', 'train'],
  },
  {
    id: 'lesson-n5-existence-locations',
    topicId: 'n5-existence-locations',
    jlpt: 'N5',
    title: 'Where Is It? あります / います & Position Words',
    titleJp: '位置と存在（あります・います）',
    summary:
      'Ask where exits, restrooms, ATMs, and lockers are using 上, 下, 中, 隣, 近く, and 前.',
    grammarFocus: ['あります vs います', 'Noun の 位置', '〜はどこですか'],
    relatedScenarioIds: ['directions', 'train-ticket', 'hotel'],
    estimatedMinutes: 11,
    targetTags: ['location', 'direction', 'station', 'basic'],
  },
  {
    id: 'lesson-n5-verb-masu-tense',
    topicId: 'n5-verb-masu-tense',
    jlpt: 'N5',
    title: 'Everyday Verbs: 〜ます / 〜ません / 〜ました',
    titleJp: '動詞のます形（現在・過去・否定）',
    summary:
      'Talk about what you do, don’t do, and already did using the four polite verb endings.',
    grammarFocus: ['〜ます', '〜ません', '〜ました / 〜ませんでした'],
    relatedScenarioIds: ['restaurant', 'hotel', 'train-ticket'],
    estimatedMinutes: 12,
    targetTags: ['verb', 'basic', 'polite', 'daily'],
  },
  {
    id: 'lesson-n5-questions-demonstratives',
    topicId: 'n5-questions-demonstratives',
    jlpt: 'N5',
    title: 'Pointing & Asking: これ・それ・あれ & 5W1H Questions',
    titleJp: 'こそあど言葉と疑問詞',
    summary:
      'Point at menus, shelves, and maps effortlessly using これ/この, どこ, いつ, いくら, and どれ.',
    grammarFocus: ['これ/それ/あれ vs この/その/あの', 'いくら / どれ / どこ', '〜ですか'],
    relatedScenarioIds: ['shopping', 'restaurant', 'konbini'],
    estimatedMinutes: 11,
    targetTags: ['question', 'shopping', 'basic', 'menu'],
  },
  // Additional N4
  {
    id: 'lesson-n4-ongoing-states',
    topicId: 'n4-ongoing-states',
    jlpt: 'N4',
    title: 'Ongoing Actions & States: 〜ています / 〜てあります',
    titleJp: '状態と継続（〜ています・〜てあります）',
    summary:
      'Describe what is happening right now, personal status (staying, knowing), and prepared arrangements.',
    grammarFocus: ['〜ています (ongoing/state)', '〜ていません', '〜てあります'],
    relatedScenarioIds: ['hotel', 'directions', 'train-ticket'],
    estimatedMinutes: 14,
    targetTags: ['verb', 'state', 'hotel', 'travel'],
  },
  {
    id: 'lesson-n4-before-after-while',
    topicId: 'n4-before-after-while',
    jlpt: 'N4',
    title: 'Timing Your Actions: 〜前に, 〜あとで, 〜ながら',
    titleJp: '時間のつながり（前に・あとで・ながら）',
    summary:
      'Sequence sightseeing, check-in, meals, and transit stops clearly with before, after, and while.',
    grammarFocus: ['dictionary + 前に', 'た-form + あとで', 'stem + ながら'],
    relatedScenarioIds: ['train-ticket', 'hotel', 'restaurant'],
    estimatedMinutes: 14,
    targetTags: ['time', 'sequence', 'travel', 'plan'],
  },
  {
    id: 'lesson-n4-obligation-advice',
    topicId: 'n4-obligation-advice',
    jlpt: 'N4',
    title: 'Rules & Advice: 〜なければなりません / 〜ほうがいい',
    titleJp: '義務とアドバイス',
    summary:
      'Ask what you need to do, understand hotel rules, and give or receive helpful recommendations.',
    grammarFocus: ['〜なければなりません', '〜なくてもいいです', '〜ほうがいいです'],
    relatedScenarioIds: ['hotel', 'train-ticket', 'konbini'],
    estimatedMinutes: 15,
    targetTags: ['rule', 'advice', 'hotel', 'polite'],
  },
  {
    id: 'lesson-n4-quoting-explaining',
    topicId: 'n4-quoting-explaining',
    jlpt: 'N4',
    title: 'Quoting & Explaining: 〜と言っていました / 〜んです',
    titleJp: '引用と説明（と言っていました・んです）',
    summary:
      'Repeat what someone told you, ask for clarification, and give natural explanations with 〜んです.',
    grammarFocus: ['〜と言っていました', '〜んです / 〜んですが', '〜の意味'],
    relatedScenarioIds: ['directions', 'hotel', 'restaurant'],
    estimatedMinutes: 14,
    targetTags: ['conversation', 'explain', 'polite', 'question'],
  },
  // Additional N3
  {
    id: 'lesson-n3-hearsay-appearance',
    topicId: 'n3-hearsay-appearance',
    jlpt: 'N3',
    title: 'Hearsay & First Impressions: 〜そうです, 〜らしい, 〜っぽい',
    titleJp: '伝聞と様態（そうです・らしい・っぽい）',
    summary:
      'Talk about reviews you heard, dishes that look delicious, and weather forecasts accurately.',
    grammarFocus: ['stem + そうです (looks)', 'plain + そうです (heard)', '〜らしい / 〜っぽい'],
    relatedScenarioIds: ['restaurant', 'shopping', 'directions'],
    estimatedMinutes: 16,
    targetTags: ['review', 'nuance', 'food', 'conversation'],
  },
  {
    id: 'lesson-n3-change-decisions',
    topicId: 'n3-change-decisions',
    jlpt: 'N3',
    title: 'Decisions & Changes: 〜ことにする / 〜ようになる',
    titleJp: '決定と変化（ことにする・ようになる）',
    summary:
      'Explain choices you made, policies that are set, and gradual changes in travel plans or habits.',
    grammarFocus: ['〜ことにします', '〜ことになっています', '〜ようになりました'],
    relatedScenarioIds: ['hotel', 'train-ticket', 'restaurant'],
    estimatedMinutes: 16,
    targetTags: ['decision', 'rule', 'change', 'travel'],
  },
  {
    id: 'lesson-n3-contrast-concession',
    topicId: 'n3-contrast-concession',
    jlpt: 'N3',
    title: 'Contrast & Expectations: 〜のに, 〜ても, 〜にもかかわらず',
    titleJp: '逆接と譲歩（のに・ても・にもかかわらず）',
    summary:
      'Express surprise when things don’t go as expected and say "even if" clearly in real situations.',
    grammarFocus: ['〜のに (despite/disappointment)', '〜ても (even if)', '〜けど / 〜けれど'],
    relatedScenarioIds: ['train-ticket', 'hotel', 'shopping'],
    estimatedMinutes: 16,
    targetTags: ['contrast', 'problem', 'nuance', 'travel'],
  },
  {
    id: 'lesson-n3-natural-connectors',
    topicId: 'n3-natural-connectors',
    jlpt: 'N3',
    title: 'Smooth Transitions: 〜ため, 〜おかげで, 〜せいで, 〜ておく',
    titleJp: '自然なつなぎ言葉と準備表現',
    summary:
      'Connect causes, credit/blame, and advance preparations so your Japanese flows like a real conversation.',
    grammarFocus: ['〜ため(に)', '〜おかげで / 〜せいで', '〜ておきます'],
    relatedScenarioIds: ['train-ticket', 'hotel', 'directions'],
    estimatedMinutes: 17,
    targetTags: ['connector', 'reason', 'plan', 'travel'],
  },
];

export interface RecommendedLesson {
  blueprint: LessonBlueprint;
  score: number;
  reasons: string[];
  matchedWeakWords: VocabItem[];
  isCompleted: boolean;
  precomputed?: PrecomputedLesson;
}

export interface LearnerAssessment {
  assessedLevel: JlptLevel;
  readinessLabel: string;
  assessmentReasons: string[];
  totalStudiedWords: number;
  masteredWordsCount: number;
  strugglingWordsCount: number;
  completedConversationsCount: number;
  completedLessonsCount: number;
  levelBreakdown: Record<JlptLevel, { studied: number; mastered: number }>;
  masteredWords: VocabItem[];
  strugglingWords: VocabItem[];
  recentWords: VocabItem[];
  completedScenarioIds: string[];
  unexploredScenarios: RoleplayScenario[];
  recommendedLessons: RecommendedLesson[];
}

export interface AssessLearnerInput {
  allVocab: readonly VocabItem[];
  cardStates: readonly CardStateRecord[];
  reviewLogs: readonly ReviewLogRecord[];
  completedConversations: readonly CompletedConversationRecord[];
  completedLessons: readonly CompletedLessonRecord[];
  adaptiveProfile: AdaptiveProfile;
  precomputedLessons?: readonly PrecomputedLesson[];
}

export function assessLearnerForLessons({
  allVocab,
  cardStates,
  reviewLogs,
  completedConversations,
  completedLessons,
  adaptiveProfile,
  precomputedLessons = [],
}: AssessLearnerInput): LearnerAssessment {
  const vocabById = new Map<string, VocabItem>();
  for (const item of allVocab) {
    vocabById.set(item.id, item);
  }

  // Track recent low ratings (1 = Again, 2 = Hard) to catch recent struggles
  const recentLowRatingItems = new Set<string>();
  const sortedLogs = [...reviewLogs].sort(
    (a, b) => new Date(b.reviewedAt).getTime() - new Date(a.reviewedAt).getTime(),
  );
  for (const log of sortedLogs.slice(0, 120)) {
    if (log.rating <= 2) {
      recentLowRatingItems.add(log.itemId);
    }
  }

  const levelBreakdown: Record<JlptLevel, { studied: number; mastered: number }> = {
    N5: { studied: 0, mastered: 0 },
    N4: { studied: 0, mastered: 0 },
    N3: { studied: 0, mastered: 0 },
  };

  const masteredWords: VocabItem[] = [];
  const strugglingEntries: Array<{ item: VocabItem; severity: number }> = [];
  const recentEntries: Array<{ item: VocabItem; ts: number }> = [];

  for (const state of cardStates) {
    const item = vocabById.get(state.itemId);
    if (!item) continue;

    const stars = getCardStars(state);
    const lapses = state.fsrsCard?.lapses ?? 0;
    const isLowRecent = recentLowRatingItems.has(state.itemId);

    levelBreakdown[item.jlpt].studied += 1;
    if (stars >= 3) {
      levelBreakdown[item.jlpt].mastered += 1;
      masteredWords.push(item);
    }

    if (stars <= 1 || lapses > 0 || isLowRecent) {
      const severity =
        (2 - Math.min(2, stars)) * 3 +
        lapses * 2 +
        (isLowRecent ? 2 : 0);
      strugglingEntries.push({ item, severity });
    }

    const ts = state.lastReviewedAt
      ? new Date(state.lastReviewedAt).getTime()
      : new Date(state.due).getTime();
    recentEntries.push({ item, ts });
  }

  strugglingEntries.sort((a, b) => b.severity - a.severity);
  recentEntries.sort((a, b) => b.ts - a.ts);

  const strugglingWords = strugglingEntries.map((e) => e.item);
  const recentWords = recentEntries.map((e) => e.item);

  const completedScenarioSet = new Set<string>();
  let totalMistakes = 0;
  let mistakeCountedRuns = 0;
  for (const conv of completedConversations) {
    completedScenarioSet.add(conv.scenarioId);
    if (typeof conv.mistakeChoices === 'number') {
      totalMistakes += conv.mistakeChoices;
      mistakeCountedRuns += 1;
    }
  }
  const avgMistakes =
    mistakeCountedRuns > 0 ? totalMistakes / mistakeCountedRuns : 0;

  const unexploredScenarios = ROLEPLAY_SCENARIOS.filter(
    (s) => !completedScenarioSet.has(s.id),
  );

  // Determine assessed level from adaptive profile + mastered vocab + completed conversations
  let assessedLevel: JlptLevel = adaptiveProfile.currentLevel;
  const n5ConvCount = completedConversations.filter(
    (c) => !c.jlpt || c.jlpt === 'N5',
  ).length;
  const n4ConvCount = completedConversations.filter(
    (c) => c.jlpt === 'N4',
  ).length;

  if (
    assessedLevel === 'N5' &&
    levelBreakdown.N5.mastered >= 35 &&
    (n5ConvCount >= 2 || completedScenarioSet.size >= 2)
  ) {
    assessedLevel = 'N4';
  } else if (
    assessedLevel === 'N4' &&
    levelBreakdown.N4.mastered >= 35 &&
    (n4ConvCount >= 2 || completedScenarioSet.size >= 4)
  ) {
    assessedLevel = 'N3';
  }

  const totalStudiedWords = cardStates.length;
  let readinessLabel = 'Building Foundations';
  if (totalStudiedWords === 0 && completedConversations.length === 0) {
    readinessLabel = 'Starter Diagnostic';
  } else if (strugglingWords.length >= 8 && avgMistakes >= 1.5) {
    readinessLabel = 'Consolidating Weak Spots';
  } else if (
    masteredWords.length >= 25 &&
    completedConversations.length >= 2
  ) {
    readinessLabel = `Solid ${assessedLevel} Progress`;
  } else if (totalStudiedWords > 0 || completedConversations.length > 0) {
    readinessLabel = `Active ${assessedLevel} Learner`;
  }

  const assessmentReasons: string[] = [];
  if (totalStudiedWords === 0) {
    assessmentReasons.push(
      'No vocab cards reviewed yet — starting with essential N5 foundations.',
    );
  } else {
    assessmentReasons.push(
      `${totalStudiedWords} studied word(s) (${masteredWords.length} mastered, ${strugglingWords.length} needing reinforcement).`,
    );
  }

  if (completedConversations.length === 0) {
    assessmentReasons.push(
      'No completed conversations logged yet — lessons will introduce real-world scenarios gently.',
    );
  } else {
    assessmentReasons.push(
      `${completedConversations.length} completed conversation(s) across ${completedScenarioSet.size}/${ROLEPLAY_SCENARIOS.length} scenarios.`,
    );
  }

  if (adaptiveProfile.currentLevel !== assessedLevel) {
    assessmentReasons.push(
      `Ready to bridge from ${adaptiveProfile.currentLevel} into ${assessedLevel} based on mastered words and conversation practice.`,
    );
  } else {
    assessmentReasons.push(
      `Aligned with your adaptive study level (${assessedLevel}).`,
    );
  }

  const completedTopicIds = new Set(completedLessons.map((l) => l.topicId));
  const precomputedByTopic = new Map<string, PrecomputedLesson>();
  for (const pre of precomputedLessons) {
    precomputedByTopic.set(pre.topicId, pre);
  }

  const recommendedLessons: RecommendedLesson[] = LESSON_BLUEPRINTS.map(
    (blueprint) => {
      let score = 0;
      const reasons: string[] = [];

      const isCompleted = completedTopicIds.has(blueprint.topicId);
      if (blueprint.jlpt === assessedLevel) {
        score += 40;
        reasons.push(`Matches your ${assessedLevel} level`);
      } else if (
        (assessedLevel === 'N5' && blueprint.jlpt === 'N4') ||
        (assessedLevel === 'N4' && blueprint.jlpt === 'N3')
      ) {
        score += 18;
      } else if (
        (assessedLevel === 'N4' && blueprint.jlpt === 'N5') ||
        (assessedLevel === 'N3' && blueprint.jlpt === 'N4')
      ) {
        score += 22;
      }

      // Match weak words against lesson tags or JLPT level
      const tagSet = new Set(blueprint.targetTags.map((t) => t.toLowerCase()));
      const matchedWeakWords = strugglingWords
        .filter(
          (w) =>
            w.jlpt === blueprint.jlpt ||
            w.tags.some((t) => tagSet.has(t.toLowerCase())),
        )
        .slice(0, 6);

      if (matchedWeakWords.length > 0) {
        score += Math.min(25, matchedWeakWords.length * 5);
        reasons.push(
          `Reinforces ${matchedWeakWords.length} weak word${matchedWeakWords.length > 1 ? 's' : ''}`,
        );
      }

      const touchesCompletedScenario = blueprint.relatedScenarioIds.some((id) =>
        completedScenarioSet.has(id),
      );
      const touchesUnexploredScenario = blueprint.relatedScenarioIds.some(
        (id) => !completedScenarioSet.has(id),
      );

      if (touchesCompletedScenario) {
        score += 12;
        reasons.push('Builds on your completed conversations');
      } else if (touchesUnexploredScenario && completedConversations.length > 0) {
        score += 8;
        reasons.push('Prepares you for a new scenario');
      }

      if (isCompleted) {
        score -= 30;
        reasons.push('Completed');
      }

      const precomputed = precomputedByTopic.get(blueprint.topicId);
      if (reasons.length === 0) {
        reasons.push(`Core ${blueprint.jlpt} grammar & usage`);
      }

      return {
        blueprint,
        score,
        reasons,
        matchedWeakWords,
        isCompleted,
        precomputed,
      };
    },
  ).sort((a, b) => b.score - a.score);

  return {
    assessedLevel,
    readinessLabel,
    assessmentReasons,
    totalStudiedWords,
    masteredWordsCount: masteredWords.length,
    strugglingWordsCount: strugglingWords.length,
    completedConversationsCount: completedConversations.length,
    completedLessonsCount: completedLessons.length,
    levelBreakdown,
    masteredWords,
    strugglingWords,
    recentWords,
    completedScenarioIds: Array.from(completedScenarioSet),
    unexploredScenarios,
    recommendedLessons,
  };
}
