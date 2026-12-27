export interface SupabaseConfig {
  url: string
  anonKey: string
}

export interface RawSupabaseEnv {
  VITE_SUPABASE_URL?: unknown
  VITE_SUPABASE_PUBLISHABLE_KEY?: unknown
  VITE_SUPABASE_ANON_KEY?: unknown
}

export type SupabaseEnvState =
  | { status: 'guest-mode'; reason: 'missing-config' }
  | { status: 'configured'; config: SupabaseConfig }
  | { status: 'error'; message: string; issues: string[] }

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const MIN_ANON_KEY_LENGTH = 20

/**
 * Validates public Supabase frontend environment variables.
 * When both variables are omitted or blank, the app runs safely in local guest mode.
 * Note: Client-side checks guard against accidental misconfiguration only;
 * real authorization and secret protection must be enforced server-side with RLS.
 */
export function validateSupabaseEnv(env: RawSupabaseEnv): SupabaseEnvState {
  const urlRaw = normalizeEnvValue(env.VITE_SUPABASE_URL)
  const publishableRaw = normalizeEnvValue(env.VITE_SUPABASE_PUBLISHABLE_KEY)
  const anonRaw = normalizeEnvValue(env.VITE_SUPABASE_ANON_KEY)
  const keyRaw = publishableRaw || anonRaw
  const keyVarName = publishableRaw
    ? 'VITE_SUPABASE_PUBLISHABLE_KEY'
    : anonRaw
      ? 'VITE_SUPABASE_ANON_KEY'
      : 'VITE_SUPABASE_PUBLISHABLE_KEY / VITE_SUPABASE_ANON_KEY'

  const hasUrlInput = urlRaw !== ''
  const hasKeyInput = keyRaw !== ''

  if (!hasUrlInput && !hasKeyInput) {
    return { status: 'guest-mode', reason: 'missing-config' }
  }

  const issues: string[] = []
  let normalizedUrl = ''

  if (!hasUrlInput) {
    issues.push('VITE_SUPABASE_URL is missing.')
  } else {
    const urlIssue = validateSupabaseUrl(urlRaw)
    if (urlIssue) {
      issues.push(urlIssue)
    } else {
      normalizedUrl = urlRaw.replace(/\/+$/u, '')
    }
  }

  if (!hasKeyInput) {
    issues.push('VITE_SUPABASE_PUBLISHABLE_KEY (or legacy VITE_SUPABASE_ANON_KEY) is missing.')
  } else {
    const keyIssue = validateSupabaseAnonKey(keyRaw, keyVarName)
    if (keyIssue) {
      issues.push(keyIssue)
    }
  }

  if (issues.length > 0) {
    return {
      status: 'error',
      message: 'Supabase configuration is invalid. Cloud features are disabled and the workspace is running in local guest mode.',
      issues,
    }
  }

  return {
    status: 'configured',
    config: {
      url: normalizedUrl,
      anonKey: keyRaw,
    },
  }
}

function normalizeEnvValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function validateSupabaseUrl(rawUrl: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return 'VITE_SUPABASE_URL must be a valid URL.'
  }

  if (parsed.username || parsed.password) {
    return 'VITE_SUPABASE_URL must not contain embedded credentials.'
  }

  const isLocalHttp = parsed.protocol === 'http:' && LOCAL_HOSTS.has(parsed.hostname)
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    return 'VITE_SUPABASE_URL must use HTTPS (HTTP is only allowed for localhost development).'
  }

  return null
}

function validateSupabaseAnonKey(anonKey: string, varName: string): string | null {
  if (/\s/u.test(anonKey)) {
    return `${varName} must not contain whitespace.`
  }

  if (anonKey.startsWith('sb_secret_')) {
    return `${varName} appears to be a secret key. Never expose secret or service-role keys in frontend variables.`
  }

  if (anonKey.length < MIN_ANON_KEY_LENGTH) {
    return `${varName} looks incomplete or too short.`
  }

  const role = tryReadJwtRole(anonKey)
  if (role === 'service_role') {
    return `${varName} contains a service_role claim. Never expose service-role keys in frontend code.`
  }

  return null
}

function tryReadJwtRole(token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const payloadSegment = parts[1]
  if (!payloadSegment) return null

  const base64 = payloadSegment.replaceAll('-', '+').replaceAll('_', '/')
  const paddingLength = (4 - (base64.length % 4)) % 4
  const padded = `${base64}${'='.repeat(paddingLength)}`

  try {
    if (typeof globalThis.atob !== 'function') return null
    const decoded = globalThis.atob(padded)
    const parsed: unknown = JSON.parse(decoded)
    if (typeof parsed === 'object' && parsed !== null && 'role' in parsed) {
      const role = (parsed as { role?: unknown }).role
      return typeof role === 'string' ? role : null
    }
  } catch {
    return null
  }

  return null
}
