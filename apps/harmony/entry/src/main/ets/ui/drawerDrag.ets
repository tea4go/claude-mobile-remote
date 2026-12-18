// Distances are in vp. The header includes the 20 vp grabber and 44 vp title.
export function startsOnDrawerHeader(startY: number): boolean {
  return startY >= 0 && startY <= 64
}

export function drawerDestination(delta: number, expanded: boolean, shrinkRoom: number): 'expand' | 'collapse' | 'dismiss' {
  if (delta >= Math.max(0, shrinkRoom) + 72) return 'dismiss'
  if (delta >= 56) return 'collapse'
  if (delta <= -56) return 'expand'
  return expanded ? 'expand' : 'collapse'
}
