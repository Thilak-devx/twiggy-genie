import { normalizeRestaurantCity } from '../restaurants/service';

export interface ConversationTurnContext {
  role: string;
  content: string;
  toolCalls?: string;
}

export interface ConversationRestaurantReference {
  id: string;
  name: string;
  city?: string;
  cuisine?: string;
}

export interface RestaurantSearchContext {
  restaurants: ConversationRestaurantReference[];
  city?: string;
}

export type MenuResolution =
  | { kind: 'clarification'; content: string }
  | { kind: 'lookup'; restaurantId: string; restaurantName: string }
  | { kind: 'search_then_lookup'; restaurantName: string; city: string };

interface PendingMenuClarification {
  request: string;
  asksFor: 'city' | 'restaurant';
}

interface PersistedToolCall {
  id?: string;
  name?: string;
  input?: unknown;
  output?: unknown;
}

function readToolCalls(serialized?: string): PersistedToolCall[] {
  if (!serialized) return [];
  try {
    const value = JSON.parse(serialized);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function readOutput(value: unknown, fallback: string): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : null;
    } catch {
      return null;
    }
  }
  try {
    const parsed = JSON.parse(fallback);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export function getLatestRestaurantSearchContext(turns: ConversationTurnContext[]): RestaurantSearchContext | undefined {
  const inputsByCallId = new Map<string, PersistedToolCall>();
  for (const turn of turns) {
    if (turn.role.toLowerCase() !== 'assistant') continue;
    for (const call of readToolCalls(turn.toolCalls)) {
      if (call.id && call.name === 'search_restaurants') inputsByCallId.set(call.id, call);
    }
  }

  let latest: RestaurantSearchContext | undefined;
  for (const turn of turns) {
    if (turn.role.toLowerCase() !== 'tool') continue;
    for (const call of readToolCalls(turn.toolCalls)) {
      if (call.name !== 'search_restaurants') continue;
      const output = readOutput(call.output, turn.content);
      if (!output) continue;
      const restaurants = Array.isArray(output.restaurants)
        ? output.restaurants.flatMap((value): ConversationRestaurantReference[] => {
          if (!value || typeof value !== 'object') return [];
          const restaurant = value as Record<string, unknown>;
          if (typeof restaurant.id !== 'string' || typeof restaurant.name !== 'string') return [];
          return [{
            id: restaurant.id,
            name: restaurant.name,
            ...(typeof restaurant.city === 'string' ? { city: restaurant.city } : {}),
            ...(typeof restaurant.cuisine === 'string' ? { cuisine: restaurant.cuisine } : {}),
          }];
        })
        : [];
      const input = call.id ? inputsByCallId.get(call.id)?.input : undefined;
      const inputCity = input && typeof input === 'object'
        ? (input as Record<string, unknown>).city
        : undefined;
      const resultCity = restaurants.find((restaurant) => restaurant.city)?.city;
      latest = {
        restaurants,
        ...(typeof resultCity === 'string'
          ? { city: normalizeRestaurantCity(resultCity) }
          : typeof inputCity === 'string' ? { city: normalizeRestaurantCity(inputCity) } : {}),
      };
    }
  }
  return latest;
}

function isMenuRequest(text: string): boolean {
  return /\b(?:menu|menus|dish list|dishes)\b/i.test(text);
}

function isExplicitRestaurantDiscovery(text: string): boolean {
  return /^\s*(?:actually\s*,?\s*)?(?:search|find|look\s+for|discover)\b/i.test(text)
    || /^\s*(?:actually\s*,?\s*)?(?:show|find)\s+(?:me\s+)?restaurants?\b/i.test(text);
}

function clarificationTarget(text: string): 'city' | 'restaurant' | undefined {
  if (!text.includes('?')) return undefined;
  if (/\b(?:city|location)\b/i.test(text)) return 'city';
  if (/\b(?:restaurant|place|name|which one)\b/i.test(text)) return 'restaurant';
  return undefined;
}

function findPendingMenuClarification(turns: ConversationTurnContext[]): PendingMenuClarification | undefined {
  let assistantIndex = -1;
  let question = '';
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn.role.toLowerCase() === 'assistant' && turn.content.trim()) {
      assistantIndex = index;
      question = turn.content;
      break;
    }
  }
  if (assistantIndex < 0) return undefined;

  const asksFor = clarificationTarget(question);
  if (!asksFor) return undefined;

  for (let index = assistantIndex - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn.role.toLowerCase() !== 'user') continue;
    if (isMenuRequest(turn.content)) return { request: turn.content, asksFor };
    return undefined;
  }
  return undefined;
}

function extractCityAnswer(text: string): string | undefined {
  if (isExplicitRestaurantDiscovery(text) || /\b(?:menu|menus|dishes|restaurant)\b/i.test(text)) return undefined;
  const candidate = text.trim()
    .replace(/^(?:in|located\s+in|the\s+city\s+is|city\s+is)\s+/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
  if (!candidate || candidate.length > 48 || /\d/.test(candidate)) return undefined;
  if (!/^[\p{L}][\p{L}\s.'-]*$/u.test(candidate) || candidate.split(/\s+/).length > 4) return undefined;
  return normalizeRestaurantCity(candidate);
}

function normalizeForMatch(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-IN');
}

function ordinalIndex(text: string): number | undefined {
  const value = normalizeForMatch(text);
  if (/\b(?:first|1st|number one|no\.\s*1)\b/.test(value)) return 0;
  if (/\b(?:second|2nd|number two|no\.\s*2)\b/.test(value)) return 1;
  if (/\b(?:third|3rd|number three|no\.\s*3)\b/.test(value)) return 2;
  if (/\b(?:fourth|4th|number four|no\.\s*4)\b/.test(value)) return 3;
  return undefined;
}

export function findRestaurantReferencesInText(
  text: string,
  restaurants: ConversationRestaurantReference[],
): ConversationRestaurantReference[] {
  const normalizedText = normalizeForMatch(text);
  return restaurants.filter((restaurant) => normalizeForMatch(restaurant.name)
    && normalizedText.includes(normalizeForMatch(restaurant.name)));
}

function explicitRestaurantName(text: string): string | undefined {
  const match = text.match(/\b(?:menu|dishes)\s+(?:of|for|at)\s+(.+?)\s*[?.!]*$/i);
  if (!match) return undefined;
  return match[1].trim().replace(/\s+in\s+[\p{L}\s.'-]+$/u, '').trim() || undefined;
}

function findCityMention(text: string): string | undefined {
  const match = text.match(/\b(?:in|near|from)\s+([\p{L}][\p{L}\s.'-]*?)\s*[?.!]*$/iu);
  if (!match) return undefined;
  const candidate = match[1].trim();
  if (!candidate || candidate.split(/\s+/).length > 4) return undefined;
  return normalizeRestaurantCity(candidate);
}

function resolveMenuRequest(
  request: string,
  context: RestaurantSearchContext | undefined,
  overrides: { city?: string; restaurantName?: string } = {},
): MenuResolution {
  const restaurants = context?.restaurants ?? [];
  const explicitRestaurantId = request.match(/\bR\d{3}\b/i)?.[0]?.toUpperCase();
  if (explicitRestaurantId) {
    const knownRestaurant = restaurants.find((restaurant) => restaurant.id === explicitRestaurantId);
    return {
      kind: 'lookup',
      restaurantId: explicitRestaurantId,
      restaurantName: knownRestaurant?.name ?? `restaurant ${explicitRestaurantId}`,
    };
  }
  const referenceText = overrides.restaurantName ?? request;
  const namedMatches = findRestaurantReferencesInText(referenceText, restaurants);
  if (namedMatches.length > 1) {
    return { kind: 'clarification', content: `I found multiple restaurants matching that name. Which one would you like the menu for?` };
  }
  if (namedMatches.length === 1) {
    return { kind: 'lookup', restaurantId: namedMatches[0].id, restaurantName: namedMatches[0].name };
  }

  const ordinal = ordinalIndex(referenceText);
  if (ordinal !== undefined && restaurants[ordinal]) {
    return { kind: 'lookup', restaurantId: restaurants[ordinal].id, restaurantName: restaurants[ordinal].name };
  }

  const name = overrides.restaurantName ?? explicitRestaurantName(request);
  const hasPronounReference = /\b(?:it|that restaurant|the restaurant)\b/i.test(referenceText);
  if (!name && (hasPronounReference || restaurants.length === 1)) {
    if (restaurants.length === 1) {
      return { kind: 'lookup', restaurantId: restaurants[0].id, restaurantName: restaurants[0].name };
    }
  }

  if (name) {
    const city = overrides.city ?? findCityMention(request) ?? context?.city;
    if (city) return { kind: 'search_then_lookup', restaurantName: name, city: normalizeRestaurantCity(city) };
    return { kind: 'clarification', content: `Which city is ${name} in?` };
  }

  if (restaurants.length > 1 || hasPronounReference) {
    return { kind: 'clarification', content: 'Which restaurant would you like the menu for?' };
  }
  return { kind: 'clarification', content: 'Which restaurant would you like the menu for?' };
}

export function resolveDeterministicMenuTurn(
  message: string,
  turns: ConversationTurnContext[],
): MenuResolution | undefined {
  if (isExplicitRestaurantDiscovery(message)) return undefined;
  const pending = findPendingMenuClarification(turns);
  const latestContext = getLatestRestaurantSearchContext(turns);
  let latestSearchResultIndex = -1;
  let lastUserIndex = -1;
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];
    if (turn.role.toLowerCase() === 'user') lastUserIndex = index;
    if (turn.role.toLowerCase() === 'tool'
      && readToolCalls(turn.toolCalls).some((call) => call.name === 'search_restaurants')) {
      latestSearchResultIndex = index;
    }
  }
  // For a fresh menu request, only reuse a search result that followed the
  // latest user turn. A pending menu clarification may intentionally refer to
  // the immediately preceding search results from before that menu question.
  const context = pending || latestSearchResultIndex > lastUserIndex ? latestContext : undefined;

  if (pending?.asksFor === 'city') {
    const city = extractCityAnswer(message);
    if (city) return resolveMenuRequest(pending.request, context, { city });
  }
  if (pending?.asksFor === 'restaurant' && !isMenuRequest(message)) {
    const answer = message.trim();
    if (answer && answer.length <= 100 && !/\b(?:search|find|actually|instead)\b/i.test(answer)) {
      return resolveMenuRequest(pending.request, context, { restaurantName: answer });
    }
  }
  if (!isMenuRequest(message)) return undefined;
  return resolveMenuRequest(message, context);
}
