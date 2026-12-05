export interface TrayGroup {
  profileId: string;
  name: string;
  startedAt: number;
  unavailable: boolean;
  tabs: { id: string; title: string; domain: string }[];
}

export function visibleTabs(groups: TrayGroup[], profileId: string | undefined, query: string) {
  const term = query.trim().toLocaleLowerCase();
  return groups.flatMap(group => group.tabs
    .filter(tab => term
      ? [group.name, tab.title, tab.domain].some(value => value.toLocaleLowerCase().includes(term))
      : group.profileId === profileId)
    .map(tab => ({ group, tab })));
}
