export function chatHistoryStart(participant: { joinedAt: Date; historyClearedAt?: Date | null }): Date {
  const cutoff = participant.historyClearedAt;
  return cutoff && cutoff >= participant.joinedAt
    ? new Date(cutoff.getTime() + 1)
    : participant.joinedAt;
}
