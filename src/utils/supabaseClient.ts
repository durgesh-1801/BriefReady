import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { validateSupabaseEnv, type SupabaseEnvState } from './supabaseEnv.ts'

export const supabaseEnvState: SupabaseEnvState = validateSupabaseEnv({
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
  VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  VITE_SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY,
})

/**
 * Initialized only when public Supabase configuration is present and valid.
 * Remains null in local guest mode or when environment validation fails.
 */
export const supabaseClient: SupabaseClient | null =
  supabaseEnvState.status === 'configured'
    ? createClient(supabaseEnvState.config.url, supabaseEnvState.config.anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          // Enabled so Supabase email password-recovery links can restore the recovery session.
          detectSessionInUrl: true,
        },
      })
    : null
