import { useState } from 'react'
import type { AccountView } from '@shared/account'
import { Button } from '@/components/form'
import { usePlatform } from '@/platform/Platform'
import { InstallApp } from './InstallApp'

/** Adapter-owned warnings survive a retry; only an account push can clear them. */
export function CompactSignIn({
  view,
  error,
}: {
  view: AccountView | null
  error: string | null
}): React.JSX.Element {
  const { installableApp, cancelSignIn } = usePlatform()
  const [actionError, setActionError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const signedOut = view?.account.status === 'signed-out' ? view.account : undefined
  const warning =
    signedOut?.error ||
    (error ? 'Could not check sign-in. Check your connection and try again.' : '')
  return (
    <main className="compact-shell compact-sign-in">
      <h1>Phosphor</h1>
      <p>Your machines. Your lanes.</p>
      {!view && !error && <p role="status">Checking sign-in…</p>}
      {signedOut?.notice === 'unreachable' && <p role="status">Can’t reach Phosphor. Retrying…</p>}
      <Button
        variant="primary"
        disabled={signingOut || view?.account.status === 'signing-in'}
        onClick={() => {
          setActionError('')
          void window.phosphor
            .invoke('account:signIn')
            .catch(() => setActionError('Could not start sign-in. Try again.'))
        }}
      >
        Sign in with GitHub
      </Button>
      {view?.account.status === 'signing-in' && (
        <p role="status">Finish signing in in your browser, then return here.</p>
      )}
      {cancelSignIn && view?.account.status === 'signing-in' && (
        <Button
          onClick={() => {
            setActionError('')
            void window.phosphor
              .invoke('account:cancelSignIn')
              .catch(() => setActionError('Could not cancel sign-in. Try again.'))
          }}
        >
          Cancel
        </Button>
      )}
      {warning && <p role="alert">{warning}</p>}
      {actionError && <p role="alert">{actionError}</p>}
      {signedOut?.notice === 'sign-out-unconfirmed' && (
        <Button
          disabled={signingOut}
          onClick={() => {
            setSigningOut(true)
            setActionError('')
            void window.phosphor
              .invoke('account:signOut')
              .catch(() =>
                setActionError('Could not confirm sign-out or remote cleanup. Retry sign out.'),
              )
              .finally(() => setSigningOut(false))
          }}
        >
          {signingOut ? 'Signing out…' : 'Retry sign out'}
        </Button>
      )}
      {installableApp && <InstallApp />}
      {installableApp && (
        <p>On iPhone, sign in again from the Home Screen icon if you install the app.</p>
      )}
    </main>
  )
}
