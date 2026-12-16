export interface PCSessionSummary { sessionId: string; title: string; status?: string; lastModified: number }
export interface PCProject { path: string; sessions: PCSessionSummary[] | null }

function latest(project: PCProject): number {
  return (project.sessions ?? []).reduce((value: number, session: PCSessionSummary) => Math.max(value, session.lastModified), 0)
}

function active(project: PCProject): number {
  return project.sessions?.some(row => row.status === 'processing' || row.status === 'needCheck') ? 1 : 0
}

// 目录新增会话，或原本空闲的目录开始执行时，手机停留列表期间应把它展开。
export function newlyRevealedProjects(previous: PCProject[], next: PCProject[]): string[] {
  const before = new Map<string, PCProject>()
  for (const project of previous) before.set(project.path, project)
  const reveal: string[] = []
  for (const project of next) {
    const old = before.get(project.path)
    const known = new Set((old?.sessions ?? []).map((row: PCSessionSummary) => row.sessionId))
    const added = (project.sessions ?? []).some((row: PCSessionSummary) => !known.has(row.sessionId))
    if (added || (active(project) > 0 && (old === undefined || active(old) === 0))) reveal.push(project.path)
  }
  return reveal
}

export function orderPCProjects(projects: PCProject[]): PCProject[] {
  return projects.map((project: PCProject): PCProject => ({ path: project.path,
    sessions: project.sessions === null ? null : project.sessions.slice().sort((a: PCSessionSummary, b: PCSessionSummary) =>
      b.lastModified - a.lastModified || a.sessionId.localeCompare(b.sessionId)) }))
    .sort((a: PCProject, b: PCProject) => active(b) - active(a) || latest(b) - latest(a) || a.path.localeCompare(b.path))
}

export function withCreatedSession(projects: PCProject[], path: string, sessionId: string, time: number): PCProject[] {
  const current = projects.find(project => project.path === path)
  const row: PCSessionSummary = { sessionId, title: '新会话', lastModified: time }
  const project: PCProject = { path, sessions: [row].concat((current?.sessions ?? []).filter(item => item.sessionId !== sessionId)) }
  return [project].concat(projects.filter(other => other.path !== path))
}

export function visibleSessionStatus(status: string, synchronized: boolean): string {
  if (!synchronized && (status === 'processing' || status === 'needCheck' || status === 'need_check')) return 'interrupted'
  return status === 'need_check' ? 'needCheck' : status
}
