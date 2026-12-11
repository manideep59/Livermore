import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../../auth/supabaseClient'
import {
  loginAccount,
  logoutAccount,
  registerAccount,
  requestPasswordReset,
  updateAccountPassword,
} from '../../auth/authService'
import { INVESTOR_PROFILES, type InvestorLevel } from '../../engine/trading/wallet'
import { profileStore } from '../../persistence/profileStore'
import type { GameProfileRecord } from '../../persistence/database'
import { createAutoSaveScheduler, type AutoSaveScheduler } from '../../persistence/autoSave'
import { useSimulationStore } from '../../features/simulation/simulationStore'
import { enqueueProfileSync, enqueueSnapshotSync, flushCloudSync, restoreCloudProfiles, restoreCloudSnapshot, importLegacyProfiles, enqueueProfileDelete } from '../../persistence/cloudSync'

type AuthMode = 'sign-in' | 'sign-up' | 'reset' | 'update-password'

function formatCapital(level: InvestorLevel): string {
  return `₹${INVESTOR_PROFILES[level].startingCapitalRupees.toLocaleString('en-IN')}`
}

function ProfileForm({ onCreate, busy }: {
  onCreate: (name: string, investorLevel: InvestorLevel) => Promise<void>
  busy: boolean
}) {
  const [name, setName] = useState('')
  const [investorLevel, setInvestorLevel] = useState<InvestorLevel>('beginner')
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    try {
      await onCreate(name, investorLevel)
      setName('')
      setInvestorLevel('beginner')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create game profile')
    }
  }

  return <form className="account-form profile-create-form" onSubmit={submit}>
    <label>Game profile name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={32} placeholder="e.g. Long-term investor" required /></label>
    <label>Investor level<select value={investorLevel} onChange={(event) => setInvestorLevel(event.target.value as InvestorLevel)}>
      {Object.entries(INVESTOR_PROFILES).map(([level, profile]) => <option key={level} value={level}>{profile.label} · {formatCapital(level as InvestorLevel)}</option>)}
    </select></label>
    <p className="account-hint">Each new profile starts with its own virtual capital and independent simulation.</p>
    {error && <p className="account-error">{error}</p>}
    <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create game profile'}</button>
  </form>
}

export function AccountGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured)
  const [authMode, setAuthMode] = useState<AuthMode>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [profiles, setProfiles] = useState<GameProfileRecord[]>([])
  const [profilesOwnerId, setProfilesOwnerId] = useState<string | null>(null)
  const profilesLoading = Boolean(session?.user.id && profilesOwnerId !== session.user.id)
  const [managerOpen, setManagerOpen] = useState(false)
  const [profileBusy, setProfileBusy] = useState(false)
  const [migrationNotice, setMigrationNotice] = useState('')
  const activeProfile = useSimulationStore((state) => state.activeProfile)
  const schedulerRef = useRef<AutoSaveScheduler | null>(null)

  useEffect(() => {
    if (!supabase) return
    let mounted = true
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return
      setSession(nextSession)
      if (event === 'PASSWORD_RECOVERY') setAuthMode('update-password')
      if (event === 'SIGNED_OUT') {
        useSimulationStore.getState().clearActiveProfile()
        setManagerOpen(false)
      }
    })
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!mounted) return
      if (sessionError) setError(sessionError.message)
      setSession(data.session)
      setAuthLoading(false)
    })
    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    const ownerId = session?.user.id
    if (!ownerId) return
    let active = true
    void (async () => {
      try {
        await restoreCloudProfiles(ownerId)
        const items = await profileStore.listProfiles(ownerId)
        if (active) setProfiles(items)
        await flushCloudSync(ownerId)
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load game profiles')
      } finally {
        if (active) setProfilesOwnerId(ownerId)
      }
    })()
    return () => { active = false }
  }, [session?.user.id])

  useEffect(() => {
    const openManager = () => setManagerOpen(true)
    window.addEventListener('livermore:manage-profiles', openManager)
    return () => window.removeEventListener('livermore:manage-profiles', openManager)
  }, [])

  useEffect(() => {
    const ownerId = session?.user.id
    const profileId = activeProfile?.id
    const profileName = activeProfile?.name
    if (!ownerId || !profileId || !profileName) return
    const scheduler = createAutoSaveScheduler({
      delayMs: 1200,
      save: async (_scheduledProfileId, _scheduledProfileName, serialized) => {
        await profileStore.saveSerialized(ownerId, profileId, serialized)
        await enqueueSnapshotSync(ownerId, profileId)
        // Local save is already durable; cloud errors remain queued for retry.
        await flushCloudSync(ownerId)
      },
      onError: (cause) => setError(cause instanceof Error ? `Autosave failed: ${cause.message}` : 'Autosave failed'),
    })
    const unsubscribe = useSimulationStore.subscribe((state, previous) => {
      if (state.controller && state.controller !== previous.controller) {
        scheduler.schedule(profileId, profileName, state.controller)
      }
    })
    const initialController = useSimulationStore.getState().controller
    if (initialController) scheduler.schedule(profileId, profileName, initialController)
    schedulerRef.current = scheduler
    return () => {
      unsubscribe()
      void scheduler.flush().catch(() => undefined).finally(() => {
        scheduler.dispose()
        if (schedulerRef.current === scheduler) schedulerRef.current = null
      })
    }
  }, [session?.user.id, activeProfile?.id, activeProfile?.name])

  const migrateLegacyProfiles = async () => {
    if (!session?.user.id) return
    setProfileBusy(true)
    setError('')
    setMigrationNotice('')
    try {
      const count = await importLegacyProfiles(session.user.id)
      const result = await flushCloudSync(session.user.id)
      await refreshProfiles()
      setMigrationNotice(`${count} legacy profile(s) imported locally. ${result.remaining} cloud sync item(s) remain queued.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Legacy profile migration failed')
    } finally {
      setProfileBusy(false)
    }
  }

  const refreshProfiles = async () => {
    if (!session?.user.id) return
    setProfiles(await profileStore.listProfiles(session.user.id))
  }

  const selectProfile = async (profile: GameProfileRecord) => {
    if (!session?.user.id) return
    setProfileBusy(true)
    setError('')
    try {
      await schedulerRef.current?.flush()
      await restoreCloudSnapshot(session.user.id, profile.id)
      await useSimulationStore.getState().loadProfile(profile)
      setManagerOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open game profile')
    } finally {
      setProfileBusy(false)
    }
  }

  const createProfile = async (name: string, investorLevel: InvestorLevel) => {
    if (!session?.user.id) throw new Error('Sign in before creating a game profile')
    setProfileBusy(true)
    try {
      const profile = await profileStore.createProfile(session.user.id, { name, investorLevel })
      await enqueueProfileSync(profile)
      await flushCloudSync(session.user.id)
      await refreshProfiles()
      await selectProfile(profile)
    } finally {
      setProfileBusy(false)
    }
  }

  const renameProfile = async (profile: GameProfileRecord) => {
    if (!session?.user.id) return
    const name = window.prompt('New game profile name', profile.name)
    if (name === null) return
    try {
      const updated = await profileStore.renameProfile(session.user.id, profile.id, name)
      await enqueueProfileSync(updated)
      await flushCloudSync(session.user.id)
      setProfiles((items) => items.map((item) => item.id === profile.id ? updated : item))
      if (activeProfile?.id === profile.id) useSimulationStore.setState({ activeProfile: updated })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not rename game profile')
    }
  }

  const deleteProfile = async (profile: GameProfileRecord) => {
    if (!session?.user.id) return
    if (profiles.length <= 1) {
      setError('Keep at least one game profile on your account.')
      return
    }
    if (!window.confirm(`Delete "${profile.name}" and its saved simulation? This cannot be undone.`)) return
    try {
      if (activeProfile?.id === profile.id) {
        await schedulerRef.current?.flush()
        useSimulationStore.getState().clearActiveProfile()
      }
      await profileStore.deleteProfile(session.user.id, profile.id)
      await enqueueProfileDelete(session.user.id, profile.id)
      await flushCloudSync(session.user.id)
      await refreshProfiles()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete game profile')
    }
  }

  const submitAuth = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (authMode === 'sign-up') {
        const result = await registerAccount(email, password, displayName)
        if (result.emailConfirmationRequired) {
          setNotice('Account created. Check your email to confirm your address, then return here to sign in.')
          setAuthMode('sign-in')
        } else {
          setNotice('Account created successfully.')
        }
      } else if (authMode === 'sign-in') {
        await loginAccount(email, password)
      } else if (authMode === 'reset') {
        await requestPasswordReset(email)
        setNotice('Password reset email sent. Follow its link to return to Livermore and choose a new password.')
      } else {
        await updateAccountPassword(newPassword)
        setNotice('Password updated successfully.')
        setAuthMode('sign-in')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Authentication failed')
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    setBusy(true)
    setError('')
    try {
      await schedulerRef.current?.flush()
      await logoutAccount()
      useSimulationStore.getState().clearActiveProfile()
      setSession(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign out')
    } finally {
      setBusy(false)
    }
  }

  if (!isSupabaseConfigured) {
    return <main className="account-screen"><section className="account-card">
      <div className="account-brand"><span className="brand-mark">L</span><div><b>LIVERMORE</b><small>ACCOUNT SETUP</small></div></div>
      <h1>Connect authentication</h1>
      <p>Livermore now uses Supabase Auth for secure accounts. Configure your Supabase project before continuing.</p>
      <ol><li>Create a Supabase project.</li><li>Run the SQL migration supplied with this update.</li><li>Copy <code>.env.example</code> to <code>.env.local</code> and add your project URL and publishable/anon key.</li><li>Restart the Vite development server.</li></ol>
      <p className="account-hint">Never place a Supabase service-role key in the browser application.</p>
    </section></main>
  }

  if (authLoading) return <main className="account-screen"><section className="account-card"><p>Checking your Livermore session…</p></section></main>

  if (session && authMode === 'update-password') {
    return <main className="account-screen"><section className="account-card">
      <div className="account-brand"><span className="brand-mark">L</span><div><b>LIVERMORE</b><small>SECURE ACCOUNT</small></div></div>
      <h1>Choose a new password</h1>
      <form className="account-form" onSubmit={submitAuth}>
        <label>New password<input type="password" minLength={8} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></label>
        {error && <p className="account-error">{error}</p>}
        {notice && <p className="account-notice">{notice}</p>}
        <button className="primary-button" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
      </form>
    </section></main>
  }

  if (!session) {
    return <main className="account-screen"><section className="account-card">
      <div className="account-brand"><span className="brand-mark">L</span><div><b>LIVERMORE</b><small>MARKET SIMULATOR</small></div></div>
      <h1>{authMode === 'sign-up' ? 'Create your account' : authMode === 'reset' ? 'Reset your password' : 'Welcome back'}</h1>
      <p>{authMode === 'sign-up' ? 'Create an account to keep your game profiles separate.' : authMode === 'reset' ? 'We will email you a secure password reset link.' : 'Sign in to access your Livermore game profiles.'}</p>
      <form className="account-form" onSubmit={submitAuth}>
        {authMode === 'sign-up' && <label>Display name<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} autoComplete="name" required /></label>}
        <label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label>
        {authMode !== 'reset' && <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} autoComplete={authMode === 'sign-up' ? 'new-password' : 'current-password'} required /></label>}
        {error && <p className="account-error">{error}</p>}
        {notice && <p className="account-notice">{notice}</p>}
        <button className="primary-button" disabled={busy}>{busy ? 'Please wait…' : authMode === 'sign-up' ? 'Create account' : authMode === 'reset' ? 'Send reset email' : 'Sign in'}</button>
      </form>
      <div className="account-links">
        {authMode === 'sign-in' && <><button onClick={() => { setAuthMode('sign-up'); setError(''); setNotice('') }}>Create account</button><button onClick={() => { setAuthMode('reset'); setError(''); setNotice('') }}>Forgot password?</button></>}
        {authMode !== 'sign-in' && <button onClick={() => { setAuthMode('sign-in'); setError(''); setNotice('') }}>Back to sign in</button>}
      </div>
    </section></main>
  }

  if (!activeProfile) {
    return <main className="account-screen"><section className="account-card account-profile-card">
      <div className="account-brand"><span className="brand-mark">L</span><div><b>LIVERMORE</b><small>GAME PROFILES</small></div></div>
      <h1>Select a game profile</h1>
      <p>Account: {session.user.email}</p>
      {profilesLoading ? <p>Loading profiles…</p> : <div className="account-profile-list">
        {profiles.map((profile) => <article className="account-profile-row" key={profile.id}>
          <div><b>{profile.name}</b><small>{INVESTOR_PROFILES[profile.investorLevel].label} · {formatCapital(profile.investorLevel)}</small></div>
          <button className="primary-button" disabled={profileBusy} onClick={() => void selectProfile(profile)}>Open</button>
        </article>)}
      </div>}
      <ProfileForm onCreate={createProfile} busy={profileBusy} />
      <button className="secondary-button" type="button" disabled={profileBusy} onClick={() => void migrateLegacyProfiles()}>Import legacy local profiles</button>
      {migrationNotice && <p className="account-notice" role="status">{migrationNotice}</p>}
      <button className="account-text-button" onClick={() => void signOut()}>Sign out</button>
    </section></main>
  }

  return <>
    {children}
    <div className="account-dock">
      <button className="account-dock-profile" onClick={() => setManagerOpen(true)} title="Manage game profiles">
        <span className="avatar">{activeProfile.name.slice(0, 1).toUpperCase()}</span>
        <span>{activeProfile.name}<small>{INVESTOR_PROFILES[activeProfile.investorLevel].label}</small></span>
        <span>⌄</span>
      </button>
      <button className="account-dock-signout" disabled={busy} onClick={() => void signOut()}>Sign out</button>
    </div>
    {managerOpen && <div className="modal-backdrop account-modal-backdrop" role="presentation" onClick={() => setManagerOpen(false)}>
      <section className="account-card account-manager" role="dialog" aria-modal="true" aria-label="Manage game profiles" onClick={(event) => event.stopPropagation()}>
        <div className="panel-heading"><div><h2>Game profiles</h2><p className="muted">{session.user.email}</p></div><button onClick={() => setManagerOpen(false)}>×</button></div>
        {error && <p className="account-error">{error}</p>}
        <div className="account-profile-list">
          {profiles.map((profile) => <article className={`account-profile-row ${activeProfile.id === profile.id ? 'current' : ''}`} key={profile.id}>
            <div><b>{profile.name}{activeProfile.id === profile.id ? ' · Active' : ''}</b><small>{INVESTOR_PROFILES[profile.investorLevel].label} · {formatCapital(profile.investorLevel)}</small></div>
            <div className="account-profile-actions">
              {activeProfile.id !== profile.id && <button className="secondary-button" disabled={profileBusy} onClick={() => void selectProfile(profile)}>Switch</button>}
              <button className="secondary-button" onClick={() => void renameProfile(profile)}>Rename</button>
              <button className="danger-button" disabled={profiles.length <= 1} onClick={() => void deleteProfile(profile)}>Delete</button>
            </div>
          </article>)}
        </div>
        <ProfileForm onCreate={createProfile} busy={profileBusy} />
        <button className="secondary-button" type="button" disabled={profileBusy} onClick={() => void migrateLegacyProfiles()}>Import legacy local profiles</button>
        {migrationNotice && <p className="account-notice" role="status">{migrationNotice}</p>}
        <div className="account-manager-footer"><button className="secondary-button" onClick={() => setManagerOpen(false)}>Close</button><button className="secondary-button" onClick={() => void signOut()}>Sign out</button></div>
      </section>
    </div>}
    {error && !managerOpen && <div className="account-toast" role="status">{error}<button onClick={() => setError('')}>×</button></div>}
  </>
}
