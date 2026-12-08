import type { VocabItem } from '../types/curriculum';

export type RelevanceTier = 1 | 2 | 3 | 4;

export interface TravelRelevance {
  tier: RelevanceTier;
  weight: number;
  label: 'curated' | 'travel' | 'everyday' | 'niche';
}

const TRAVEL_CONVERSATION_RE =
  /\b(train|station|ticket|bus|taxi|subway|airport|flight|hotel|inn|ryokan|room|check.?in|check.?out|reserv\w*|book|menu|food|meal|eat|drink|water|coffee|tea|beer|wine|sake|restaurant|cafe|shop|store|buy|sell|bill|check|pay|cash|card|price|cost|yen|money|change|cheap|expensive|size|bag|receipt|tax.?free|duty.?free|refund|exchange|map|street|road|corner|bridge|left|right|straight|north|south|east|west|near|far|close|exit|entrance|floor|elevator|stairs|restroom|toilet|bathroom|hospital|doctor|medicine|pharmacy|allergy|sick|pain|help|excuse me|sorry|thank|please|welcome|hello|goodbye|morning|afternoon|evening|night|today|tomorrow|yesterday|now|time|hour|minute|week|weekend|weather|rain|snow|sunny|hot|cold|warm|cool|luggage|baggage|suitcase|passport|seat|window|aisle|smoking|open|closed|wait|hurry|late|early|delay|lost|find|ask|tell|understand|speak|english|japanese|recommend|delicious|tasty|sweet|spicy|salty|fresh|walk|ride|transfer|arriv\w*|depart\w*|vehicle|sightseeing|temple|shrine|park|museum|souvenir|photo|picture|friend|family|name|live|from|go|come|return|stay|sleep|wake|want|like|need|can|possible|okay|fine|alright|good|bad|big|small|new|old|busy|crowded|quiet|clean|convenient|safe|danger|emergency|manners|etiquette|bother|trouble|permission|drunk|itchy|repair|umbrella|clothes|shirt|shoes|coat|breakfast|lunch|dinner|snack|hot spring|onsen|wifi|phone|charge|fare|adjustment|platform|gate|travel\w*|tour\w*)\b/i;

const NICHE_HYPER_SPECIFIC_RE =
  /\b(parliament|congress|constitution|cabinet|ministry|election|lawsuit|prosecut|indict|statute|military|army|navy|troops|weapon|warfare|treaty|diploma|philosophy|chemistry|physics|biology|algebra|geometry|equation|molecule|atom|electron|geology|astronomy|agriculture|forestry|fishery|export|import|tariff|inflation|recession|dividend|shareholder|bureaucracy|ideology|feudal|emperor|shogun|scripture|thesis|dissertation|editorial|census|statistics|chromosome|bacteria|suicide|homicide|murder|criminal|detective|coal|ore|buttocks|propagat|eternity|perpetuity|immortality|decease|act \(law)\b/i;

export function getTravelRelevance(item: VocabItem): TravelRelevance {
  if (item.id.includes('_travel_')) {
    return { tier: 4, weight: 6.0, label: 'curated' };
  }

  const text = `${item.meaning} ${item.tags.join(' ')}`;
  if (TRAVEL_CONVERSATION_RE.test(text)) {
    return { tier: 3, weight: 3.5, label: 'travel' };
  }

  if (NICHE_HYPER_SPECIFIC_RE.test(text)) {
    return { tier: 1, weight: 0.25, label: 'niche' };
  }

  return { tier: 2, weight: 1.4, label: 'everyday' };
}
