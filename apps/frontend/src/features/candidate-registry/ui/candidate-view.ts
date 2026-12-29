import type { CandidateAssignment } from '../../../entities/candidate/model/candidate.types';

export function candidateView(
  requested: string | null,
  manager: boolean,
  archived: boolean,
  filterManager: string,
  sla: string,
  userId?: string,
) {
  // Archived records no longer have live assignments. An explicit scope wins.
  const mine = requested === 'mine' ||
    (requested !== 'all' && manager && !archived && !filterManager);
  return {
    scope: mine ? 'mine' as const : 'all' as const,
    // Apply the deadline to the viewer's assignment, not a colleague's.
    managerUserId: filterManager || (mine && sla ? userId : undefined),
  };
}

export function priorityAssignment(
  assignments: CandidateAssignment[],
  managerId?: string,
) {
  const personal = assignments.find(item => item.manager.id === managerId);
  if (personal) return personal;
  return assignments.reduce<CandidateAssignment | undefined>((first, item) => {
    if (!first) return item;
    if (!!first.firstRespondedAt !== !!item.firstRespondedAt) {
      return first.firstRespondedAt ? item : first;
    }
    return item.responseDueAt < first.responseDueAt ? item : first;
  }, undefined);
}

const moscowClock = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit',
});
const moscowDay = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: 'numeric', month: 'short',
});
export function responseDeadline(item: CandidateAssignment, now = new Date()) {
  if (item.firstRespondedAt) return 'Ответ получен';
  const date = new Date(item.responseDueAt);
  const day = moscowDay.format(date);
  const when = (day === moscowDay.format(now) ? '' : day + ', ') + moscowClock.format(date);
  return (date <= now ? 'Просрочено · ' : 'До ') + when;
}
