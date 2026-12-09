export interface ReactionTouch {
  id: string;
  x: number;
  y: number;
  at: number;
}

export function movedBeyondReactionTap(start: ReactionTouch, point: { x: number; y: number }): boolean {
  return Math.hypot(point.x - start.x, point.y - start.y) > 12;
}

export function classifyReactionTap(start: ReactionTouch, end: ReactionTouch, previous: ReactionTouch | null): 'ignore' | 'first' | 'double' {
  if (start.id !== end.id || end.at - start.at > 250 || movedBeyondReactionTap(start, end)) return 'ignore';
  if (previous?.id === end.id && end.at - previous.at <= 300 && Math.hypot(end.x - previous.x, end.y - previous.y) <= 28) return 'double';
  return 'first';
}
