import type { Session, User } from '@supabase/supabase-js'
import { requireSupabase } from './supabaseClient'

export interface AuthResult {
  user: User | null
  session: Session | null
  emailConfirmationRequired: boolean
}

export async function registerAccount(email: string, password: string, displayName: string): Promise<AuthResult> {
  const client = requireSupabase()
  const { data, error } = await client.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: { data: { display_name: displayName.trim() } },
  })
  if (error) throw error
  return {
    user: data.user,
    session: data.session,
    emailConfirmationRequired: Boolean(data.user && !data.session),
  }
}

export async function loginAccount(email: string, password: string): Promise<AuthResult> {
  const { data, error } = await requireSupabase().auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  })
  if (error) throw error
  return { user: data.user, session: data.session, emailConfirmationRequired: false }
}

export async function logoutAccount(): Promise<void> {
  const { error } = await requireSupabase().auth.signOut()
  if (error) throw error
}

export async function requestPasswordReset(email: string): Promise<void> {
  const redirectTo = `${window.location.origin}/`
  const { error } = await requireSupabase().auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo })
  if (error) throw error
}

export async function updateAccountPassword(password: string): Promise<void> {
  const { error } = await requireSupabase().auth.updateUser({ password })
  if (error) throw error
}
