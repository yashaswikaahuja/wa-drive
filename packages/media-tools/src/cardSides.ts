/**
 * Front and back of ID cards in Print Doc (docs/decisions/one-operator-tool.md, "Aadhaar both
 * sides"). Pure decisions, no DOM and no network, so they are unit-tested in node
 * (cardSides.test.ts). The page does the fetching and the placing.
 *
 *   - Front goes first, then back.
 *   - Pressing Print (or PDF, or Save) asks for the other side of every card in the document whose
 *     other side is not in it. The same card number on both: added. Only the name matched: the
 *     operator is asked first. Not found: said, and the card prints alone. A side the operator
 *     said no to is not asked again.
 */

export type CardSide = 'front' | 'back';

/** What `GET /api/customers/card-siblings/:phone/:fileId` answers (`via` is missing on an old backend). */
export type SiblingsAnswer = {
  type: string | null;
  side: CardSide | null;
  orderedFileIds: string[];
  via?: 'number' | 'name' | null;
};

export const otherSide = (side: CardSide): CardSide => (side === 'front' ? 'back' : 'front');

/**
 * Fronts before backs, otherwise in the order given. When any side is unknown the order is left
 * alone: a guess could put the back first.
 */
export function frontFirst<T>(items: T[], sideOf: (item: T) => CardSide | null | undefined): T[] {
  const sides = items.map((it) => sideOf(it));
  if (sides.some((s) => s !== 'front' && s !== 'back')) return items.slice();
  return items
    .map((it, i) => ({ it, rank: sides[i] === 'front' ? 0 : 1, i }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.it);
}

/**
 * Put the cards of a list in front-first order, leaving everything else where it is: the cards keep
 * the places the cards had (so a marksheet between two cards stays between them).
 */
export function frontFirstInSlots<T>(
  all: T[],
  isCard: (item: T) => boolean,
  sideOf: (item: T) => CardSide | null | undefined,
): T[] {
  const cards = frontFirst(all.filter(isCard), sideOf);
  let next = 0;
  return all.map((it) => (isCard(it) ? cards[next++]! : it));
}

export type PairPlan =
  | { kind: 'none' }
  /** The other side is not there and was not found. `side` is the side that is missing. */
  | { kind: 'missing'; cardId: string; side: CardSide }
  /** Same card number: add `siblingId` (a `side` side) without asking. */
  | { kind: 'add'; cardId: string; siblingId: string; side: CardSide }
  /** Matched by name only (or the server did not say): ask the operator first. */
  | { kind: 'ask'; cardId: string; siblingId: string; side: CardSide };

/**
 * What to do about the other side of one card that is in the document.
 * `inDoc` is every Drive file already in the document; `declined` the sides the operator refused.
 */
export function planOtherSide(
  cardId: string,
  answer: SiblingsAnswer | null,
  inDoc: ReadonlySet<string>,
  declined: ReadonlySet<string>,
): PairPlan {
  if (!answer || !answer.type || !answer.side) return { kind: 'none' };
  const side = otherSide(answer.side);
  const siblingId = (answer.orderedFileIds || []).find((id) => id && id !== cardId);
  if (!siblingId) return { kind: 'missing', cardId, side };
  if (inDoc.has(siblingId) || declined.has(siblingId)) return { kind: 'none' };
  return answer.via === 'number'
    ? { kind: 'add', cardId, siblingId, side }
    : { kind: 'ask', cardId, siblingId, side };
}
