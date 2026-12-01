import {
  ENDED,
  accessToken,
  adopt,
  endLocally,
  persist,
  setState,
  signedIn,
  type AccessToken,
  type AccountRuntime,
  type NativeAccountPorts,
  type NativeAccountState,
} from './account-state'
import { runSignIn } from './sign-in'

export type { AccessToken, NativeAccountPorts, NativeAccountState } from './account-state'
export { REFRESH_EARLY_MS } from './account-state'

async function restore(rt: AccountRuntime): Promise<NativeAccountState> {
  if (rt.state.status !== 'restoring') return rt.state
  const gen = rt.generation
  const remembered = await rt.ports.vault.load().catch(() => null)
  if (gen !== rt.generation || rt.state.status !== 'restoring') return rt.state
  if (!remembered) return setState(rt, { status: 'signed-out' })
  rt.held = {
    ...remembered,
    user: { id: remembered.userId, login: null, name: null },
    access: null,
  }
  signedIn(rt, true)
  // Offline here keeps the remembered session; the next accessToken() retries.
  await accessToken(rt)
  return rt.state
}

async function finishSignIn(rt: AccountRuntime, gen: number): Promise<NativeAccountState> {
  const { auth } = rt.ports
  const outcome = await runSignIn(rt.ports, () => gen === rt.generation)
  if (outcome.kind === 'stale') {
    if (outcome.session) void auth.revoke(outcome.session.accessToken).catch(() => undefined)
    return rt.state
  }
  if (outcome.kind === 'cancelled') return setState(rt, { status: 'signed-out' })
  if (outcome.kind === 'failed')
    return setState(rt, { status: 'signed-out', message: outcome.message })
  rt.held = adopt(outcome.session, null)
  const remembered = await persist(rt, gen)
  if (gen !== rt.generation) {
    // Cancelled or signed out while the keychain write waited.
    void auth.revoke(outcome.session.accessToken).catch(() => undefined)
    return rt.state
  }
  return signedIn(rt, remembered)
}

function signIn(rt: AccountRuntime): Promise<NativeAccountState> {
  if (rt.signing) return rt.signing
  if (rt.state.status === 'signed-in' || rt.state.status === 'restoring')
    return Promise.resolve(rt.state)
  const gen = ++rt.generation
  setState(rt, { status: 'signing-in' })
  const run = finishSignIn(rt, gen).finally(() => {
    if (rt.signing === run) rt.signing = null
  })
  rt.signing = run
  return run
}

function cancelSignIn(rt: AccountRuntime): void {
  if (!rt.signing) return
  rt.generation++
  rt.signing = null
  rt.ports.dismissAuthSession?.()
  setState(rt, { status: 'signed-out' })
}

/** Local sign-out always completes, even offline; remote cleanup is best effort. */
async function signOut(rt: AccountRuntime): Promise<void> {
  const { ports } = rt
  const previous = rt.held
  cancelSignIn(rt)
  await endLocally(rt)
  if (!previous) return
  const access = previous.access
  let token = access && access.expiresAt > ports.now() ? access.token : null
  token ??= await ports.auth.refresh(previous.refreshToken).then(
    (fresh) => (fresh.user.id === previous.userId ? fresh.accessToken : null),
    () => null,
  )
  if (!token) return
  if (previous.clientId && ports.revokeClient)
    await ports.revokeClient(token, previous.clientId).catch(() => undefined)
  await ports.auth.revoke(token).catch(() => undefined)
}

async function setClientId(rt: AccountRuntime, clientId: string | null): Promise<void> {
  if (!rt.held || rt.held.clientId === clientId) return
  const gen = rt.generation
  rt.held = { ...rt.held, clientId }
  const remembered = await persist(rt, gen)
  if (gen !== rt.generation) return
  if (rt.state.status === 'signed-in' && rt.state.remembered !== remembered)
    signedIn(rt, remembered)
}

export function createNativeAccount(ports: NativeAccountPorts) {
  const rt: AccountRuntime = {
    ports,
    state: { status: 'restoring' },
    held: null,
    generation: 0,
    refreshing: null,
    signing: null,
    writes: Promise.resolve(),
    listeners: new Set(),
  }
  return {
    state: (): NativeAccountState => rt.state,
    subscribe(listener: () => void): () => void {
      rt.listeners.add(listener)
      return () => {
        rt.listeners.delete(listener)
      }
    },
    restore: () => restore(rt),
    signIn: () => signIn(rt),
    cancelSignIn: () => cancelSignIn(rt),
    signOut: () => signOut(rt),
    accessToken: (): Promise<AccessToken> => accessToken(rt),
    /** Control refused a token we sent: refresh once, or end the session if that fails. */
    unauthorized: (): Promise<AccessToken> => accessToken(rt, true),
    /** Control refused a freshly refreshed token too: the session is gone. */
    expire: () => endLocally(rt, ENDED),
    /** Grants bind `sub`, `sid` and this install's client. */
    session(): { ownerId: string; sessionId: string; clientId: string | null } | null {
      const held = rt.held
      return held && rt.state.status === 'signed-in'
        ? { ownerId: held.userId, sessionId: held.sessionId, clientId: held.clientId }
        : null
    },
    setClientId: (clientId: string | null) => setClientId(rt, clientId),
  }
}

export type NativeAccount = ReturnType<typeof createNativeAccount>
