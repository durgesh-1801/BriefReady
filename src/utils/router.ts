export type WorkspacePage = 'new-analysis' | 'review' | 'brief'

export type AppRoute =
  | { name: 'new-analysis' }
  | { name: 'projects' }
  | { name: 'project-review'; projectId: string }
  | { name: 'project-brief'; projectId: string }
  | { name: 'share'; token: string }
  | { name: 'sign-in' }
  | { name: 'sign-up' }
  | { name: 'reset-password' }
  | { name: 'not-found'; pathname: string }

export const LOCAL_PROJECT_ID = 'local'
const ROUTE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

export function isValidRouteProjectId(projectId: string): boolean {
  return projectId === LOCAL_PROJECT_ID || ROUTE_UUID_PATTERN.test(projectId)
}

export interface HistoryLike {
  pushState: (data: unknown, unused: string, url?: string | URL | null) => void
  replaceState: (data: unknown, unused: string, url?: string | URL | null) => void
}

export interface LocationLike {
  pathname: string
}

export interface WindowNavigationLike {
  location: LocationLike
  history: HistoryLike
  addEventListener: (type: 'popstate', listener: () => void) => void
  removeEventListener: (type: 'popstate', listener: () => void) => void
}

export interface NavigationOptions {
  replace?: boolean
}

export function normalizePathname(rawPathname: string): string {
  const withoutQueryOrHash = rawPathname.split(/[?#]/u, 1)[0] ?? '/'
  const withLeadingSlash = withoutQueryOrHash.startsWith('/') ? withoutQueryOrHash : `/${withoutQueryOrHash}`
  if (withLeadingSlash.length > 1) {
    return withLeadingSlash.replace(/\/+$/u, '') || '/'
  }
  return withLeadingSlash
}

function decodeRouteSegment(segment: string): string | null {
  if (segment.length === 0) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    return null
  }
  if (
    decoded.trim().length === 0 ||
    decoded === '.' ||
    decoded === '..' ||
    decoded.includes('/') ||
    decoded.includes('\\') ||
    hasControlCharacter(decoded)
  ) {
    return null
  }
  return decoded
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** Parses a browser pathname into a strongly typed application route. */
export function parseRoute(rawPathname: string): AppRoute {
  const pathname = normalizePathname(rawPathname)
  if (pathname === '/') return { name: 'new-analysis' }
  if (pathname === '/projects') return { name: 'projects' }
  if (pathname === '/auth/sign-in') return { name: 'sign-in' }
  if (pathname === '/auth/sign-up') return { name: 'sign-up' }
  if (pathname === '/auth/reset-password') return { name: 'reset-password' }

  const segments = pathname.slice(1).split('/')

  if (segments.length === 3 && segments[0] === 'projects') {
    const projectId = decodeRouteSegment(segments[1] ?? '')
    const view = segments[2]
    if (projectId && isValidRouteProjectId(projectId) && view === 'review') {
      return { name: 'project-review', projectId }
    }
    if (projectId && isValidRouteProjectId(projectId) && view === 'brief') {
      return { name: 'project-brief', projectId }
    }
    return { name: 'not-found', pathname }
  }

  if (segments.length === 2 && segments[0] === 'share') {
    const token = decodeRouteSegment(segments[1] ?? '')
    if (token) return { name: 'share', token }
    return { name: 'not-found', pathname }
  }

  return { name: 'not-found', pathname }
}

/** Serializes a route back to its canonical History API path. */
export function formatRoutePath(route: Exclude<AppRoute, { name: 'not-found' }>): string {
  switch (route.name) {
    case 'new-analysis':
      return '/'
    case 'projects':
      return '/projects'
    case 'project-review':
      return `/projects/${encodeURIComponent(route.projectId)}/review`
    case 'project-brief':
      return `/projects/${encodeURIComponent(route.projectId)}/brief`
    case 'share':
      return `/share/${encodeURIComponent(route.token)}`
    case 'sign-in':
      return '/auth/sign-in'
    case 'sign-up':
      return '/auth/sign-up'
    case 'reset-password':
      return '/auth/reset-password'
  }
}

export function workspacePageToRoute(page: WorkspacePage, projectId: string = LOCAL_PROJECT_ID): Exclude<AppRoute, { name: 'not-found' }> {
  switch (page) {
    case 'new-analysis':
      return { name: 'new-analysis' }
    case 'review':
      return { name: 'project-review', projectId }
    case 'brief':
      return { name: 'project-brief', projectId }
  }
}

export function routeToWorkspacePage(route: AppRoute): WorkspacePage | null {
  switch (route.name) {
    case 'new-analysis':
      return 'new-analysis'
    case 'project-review':
      return 'review'
    case 'project-brief':
      return 'brief'
    default:
      return null
  }
}

export function readBrowserRoute(nav: Pick<WindowNavigationLike, 'location'> | undefined = getDefaultWindow()): AppRoute {
  if (!nav) return { name: 'new-analysis' }
  return parseRoute(nav.location.pathname)
}

export function navigateToPath(
  path: string,
  options: NavigationOptions = {},
  nav: Pick<WindowNavigationLike, 'location' | 'history'> | undefined = getDefaultWindow(),
): AppRoute {
  const normalized = normalizePathname(path)
  if (nav && normalizePathname(nav.location.pathname) !== normalized) {
    if (options.replace) {
      nav.history.replaceState(null, '', normalized)
    } else {
      nav.history.pushState(null, '', normalized)
    }
  }
  return parseRoute(normalized)
}

export function subscribeToPopState(
  listener: (route: AppRoute) => void,
  nav: WindowNavigationLike | undefined = getDefaultWindow(),
): () => void {
  if (!nav) return () => undefined
  const handlePopState = () => listener(parseRoute(nav.location.pathname))
  nav.addEventListener('popstate', handlePopState)
  return () => nav.removeEventListener('popstate', handlePopState)
}

function getDefaultWindow(): WindowNavigationLike | undefined {
  return typeof window === 'undefined' ? undefined : window
}
