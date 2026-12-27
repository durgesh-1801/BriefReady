import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { validateSupabaseEnv } from '../src/utils/supabaseEnv.ts'

function makeFakeJwt(role: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ iss: 'supabase', role })).toString('base64url')
  return `${header}.${payload}.signature-placeholder`
}

describe('validateSupabaseEnv', () => {
  it('enters local guest mode when both variables are absent or blank', () => {
    assert.deepStrictEqual(validateSupabaseEnv({}), {
      status: 'guest-mode',
      reason: 'missing-config',
    })
    assert.deepStrictEqual(
      validateSupabaseEnv({ VITE_SUPABASE_URL: '   ', VITE_SUPABASE_ANON_KEY: '' }),
      { status: 'guest-mode', reason: 'missing-config' },
    )
  })

  it('accepts modern VITE_SUPABASE_PUBLISHABLE_KEY and prefers it over legacy anon key', () => {
    const publishableKey = 'sb_publishable_example_public_key_123456'
    const state = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'https://example-project.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      VITE_SUPABASE_ANON_KEY: makeFakeJwt('anon'),
    })
    assert.deepStrictEqual(state, {
      status: 'configured',
      config: {
        url: 'https://example-project.supabase.co',
        anonKey: publishableKey,
      },
    })
  })

  it('rejects secret keys in VITE_SUPABASE_PUBLISHABLE_KEY without echoing the value', () => {
    const secretKey = 'sb_secret_never_put_in_frontend_999999'
    const state = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'https://example-project.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: secretKey,
    })
    assert.equal(state.status, 'error')
    assert.ok(state.issues.some((issue) => issue.includes('VITE_SUPABASE_PUBLISHABLE_KEY')))
    assert.ok(!state.issues.join(' ').includes(secretKey))
  })

  it('accepts valid HTTPS Supabase configuration and trims trailing slashes', () => {
    const anonKey = makeFakeJwt('anon')
    const state = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'https://example-project.supabase.co///',
      VITE_SUPABASE_ANON_KEY: anonKey,
    })

    assert.deepStrictEqual(state, {
      status: 'configured',
      config: {
        url: 'https://example-project.supabase.co',
        anonKey,
      },
    })
  })

  it('allows HTTP only for localhost development URLs', () => {
    const anonKey = makeFakeJwt('anon')
    const localState = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: anonKey,
    })
    assert.equal(localState.status, 'configured')

    const insecureRemote = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'http://example-project.supabase.co',
      VITE_SUPABASE_ANON_KEY: anonKey,
    })
    assert.equal(insecureRemote.status, 'error')
    assert.ok(insecureRemote.issues.some((issue) => /HTTPS/u.test(issue)))
  })

  it('reports partial configuration as an error', () => {
    const missingKey = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'https://example-project.supabase.co',
      VITE_SUPABASE_ANON_KEY: '',
    })
    assert.equal(missingKey.status, 'error')
    assert.ok(missingKey.issues.some((issue) => issue.includes('VITE_SUPABASE_PUBLISHABLE_KEY') && issue.includes('is missing')))

    const missingUrl = validateSupabaseEnv({
      VITE_SUPABASE_URL: undefined,
      VITE_SUPABASE_ANON_KEY: makeFakeJwt('anon'),
    })
    assert.equal(missingUrl.status, 'error')
    assert.ok(missingUrl.issues.some((issue) => issue.includes('VITE_SUPABASE_URL is missing')))
  })

  it('rejects malformed URLs and URLs containing embedded credentials', () => {
    const badUrl = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'not-a-url',
      VITE_SUPABASE_ANON_KEY: makeFakeJwt('anon'),
    })
    assert.equal(badUrl.status, 'error')
    assert.ok(badUrl.issues.some((issue) => /valid URL/u.test(issue)))

    const credUrl = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'https://user:pass@example-project.supabase.co',
      VITE_SUPABASE_ANON_KEY: makeFakeJwt('anon'),
    })
    assert.equal(credUrl.status, 'error')
    assert.ok(credUrl.issues.some((issue) => /embedded credentials/u.test(issue)))
  })

  it('rejects secret keys and service_role JWTs without echoing the key value', () => {
    const secretPrefix = 'sb_secret_super_sensitive_token_123456'
    const secretState = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'https://example-project.supabase.co',
      VITE_SUPABASE_ANON_KEY: secretPrefix,
    })
    assert.equal(secretState.status, 'error')
    assert.ok(secretState.issues.some((issue) => /secret/iu.test(issue)))
    assert.ok(!secretState.issues.join(' ').includes(secretPrefix))

    const serviceRoleJwt = makeFakeJwt('service_role')
    const serviceRoleState = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'https://example-project.supabase.co',
      VITE_SUPABASE_ANON_KEY: serviceRoleJwt,
    })
    assert.equal(serviceRoleState.status, 'error')
    assert.ok(serviceRoleState.issues.some((issue) => /service_role/u.test(issue)))
    assert.ok(!serviceRoleState.issues.join(' ').includes(serviceRoleJwt))
  })

  it('rejects keys that are too short or contain whitespace', () => {
    const shortKey = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'https://example-project.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'too-short',
    })
    assert.equal(shortKey.status, 'error')
    assert.ok(shortKey.issues.some((issue) => /too short/u.test(issue)))

    const whitespaceKey = validateSupabaseEnv({
      VITE_SUPABASE_URL: 'https://example-project.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'valid-length-key with-space-inside',
    })
    assert.equal(whitespaceKey.status, 'error')
    assert.ok(whitespaceKey.issues.some((issue) => /whitespace/u.test(issue)))
  })
})
