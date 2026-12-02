import type {
  LocalMachineAction,
  LocalMachineStatus,
  LocalServiceInstall,
} from '@phosphor/shared/ipc'
import { localMachineLabel, localMachineName } from '@/lib/localMachine'
import {
  limitsLines,
  lockedHeadline,
  otherServiceLine,
  refusalCause,
  waitingLanesLine,
} from '@/lib/localMachineNotice'
import { installFailureCause } from './installFailureCause'

/**
 * Settings → Advanced → Phosphor service as one status card: a headline for the
 * state, why it is so, what the user can do, and the buttons that do it. Pure
 * wording over `LocalMachineStatus`; main still decides which action is legal.
 */

/** `restart` is **Restart Phosphor** (`app:relaunch`); `reconnect` retries the service connection. */
export type ServiceCardButton =
  | { kind: 'action'; action: LocalMachineAction; label: string }
  | { kind: 'restart' }
  | { kind: 'reconnect' }

export interface ServiceCardPart {
  why: string[]
  /** What the user can do about it, in a sentence. */
  fix?: string
  buttons: ServiceCardButton[]
  /** The raw step and code, or installer text, behind the **Details** disclosure. */
  details?: string
}

export interface ServiceCardView extends ServiceCardPart {
  tone: 'ok' | 'working' | 'attention'
  headline: string
}

const act = (action: LocalMachineAction, label: string): ServiceCardButton => ({
  kind: 'action',
  action,
  label,
})
const RESTART: ServiceCardButton = { kind: 'restart' }
const RETRY = act('retry-migration', 'Retry')
const EXPORT = act('export-diagnostics', 'Export diagnostics')
const IN_DESKTOP = 'Lanes run in Desktop for now'
const ON_SERVICE = 'Lanes run on the Phosphor service'
const inDesktop = () => `${localMachineLabel()} keeps running its lanes in Desktop.`
const stepCode = (failure: LocalMachineStatus['failure']) =>
  failure ? `${failure.step}: ${failure.code}` : undefined
const RETRY_THEN_RESTART = 'Press Retry, then restart Phosphor to try again.'

type View = ServiceCardView
const view = (tone: View['tone'], headline: string, part: ServiceCardPart): View => ({
  tone,
  headline,
  ...part,
})

/** The background install while in-app or locked: what it is doing, or why it cannot finish. */
function installView(install: LocalServiceInstall | undefined, locked: boolean): View | null {
  const version = install?.version ? ` ${install.version}` : ''
  const meanwhile = locked ? [] : [`${inDesktop()} Nothing to do yet.`]
  switch (install?.state) {
    case 'checking':
      return view('working', IN_DESKTOP, {
        why: [`Checking for a Phosphor service release for ${localMachineName()}…`, ...meanwhile],
        buttons: [],
      })
    case 'installing':
      return view('working', IN_DESKTOP, {
        why: [
          install.step === 'setup'
            ? `Setting up the Phosphor service${version}…`
            : `Downloading the Phosphor service${version}…`,
          ...meanwhile,
        ],
        buttons: [],
      })
    case 'installed':
      return view('attention', 'Ready to move lanes to the Phosphor service', {
        why: [
          `Phosphor service${version} is installed. ${localMachineLabel()} moves its lanes to it the next time Phosphor starts.`,
          ...(install.latest
            ? [`${install.latest} is newer. Once lanes move, update it under Advanced → Software.`]
            : []),
        ],
        fix: 'Restart Phosphor to move them now.',
        buttons: [RESTART],
      })
    case 'failed':
      return failedInstallView(install.detail ?? 'unknown error', locked)
    case 'blocked':
      // Only a set-up release too old to take the lanes names both versions (`needs-update`).
      if (install.version && install.latest)
        return mustUpdateView(install.version, install.latest, locked)
      return install.detail ? waitingInstallView(install.detail, locked) : null
    case 'waiting':
      return install.detail ? waitingInstallView(install.detail, locked) : null
    default:
      return null
  }
}

/** The headline once, then the cause in plain words; a known cause keeps the raw text under Details. */
function failedInstallView(detail: string, locked: boolean): View {
  const known = installFailureCause(detail)
  const meanwhile = locked ? [] : [inDesktop()]
  return view('attention', 'Couldn’t set up the Phosphor service', {
    why: [known?.cause ?? `The installer reported: ${detail.replace(/\.$/, '')}.`, ...meanwhile],
    fix:
      known?.fix ??
      (locked
        ? 'Fix the cause above if you can, then press Retry.'
        : 'Fix the cause above if you can. Phosphor tries again later; restart Phosphor to try now.'),
    buttons: locked || known?.restart === false ? [] : [RESTART],
    ...(known ? { details: detail } : {}),
  })
}

/** Setup waits on something outside Phosphor (a release, pi, the key, another install). */
function waitingInstallView(detail: string, locked: boolean): View {
  const known = installFailureCause(detail)
  if (!known)
    return view('working', IN_DESKTOP, {
      why: [detail],
      fix: 'Phosphor tries again later.',
      buttons: [],
    })
  return view('attention', IN_DESKTOP, {
    why: [known.cause],
    fix: known.fix,
    buttons: locked || !known.restart ? [] : [RESTART],
    details: detail,
  })
}

/** Desktop never updates a service that was set up, and stops checking until the next launch. */
function mustUpdateView(version: string, latest: string, locked: boolean): View {
  return view('attention', 'The Phosphor service must update first', {
    why: [
      `Phosphor service ${version} is installed but too old to run ${localMachineName()}’s lanes; ${latest} can. Phosphor doesn’t update a service that was already set up.`,
      ...(locked ? [] : [inDesktop()]),
    ],
    fix: 'Run phosphor update in a terminal, then restart Phosphor.',
    buttons: [RESTART],
  })
}

/** Packaged builds: This Mac runs no lanes in Desktop until they move to the service. */
function lockedView(status: LocalMachineStatus): View {
  const why = [lockedHeadline(), ...[waitingLanesLine(status) ?? []].flat()]
  if (status.blocked?.reason === 'unsupported')
    return view('attention', 'The Phosphor service isn’t available here', {
      why: [...why, `There is no Phosphor service release for ${localMachineName()} yet.`],
      fix: 'Check for a Phosphor update; your lanes wait, and nothing was deleted.',
      buttons: [],
    })
  const install = installView(status.install, true)
  return view(install?.tone === 'attention' ? 'attention' : 'working', 'Waiting for setup', {
    why: [...why, ...(install?.why ?? ['Setting up the Phosphor service…'])],
    fix: install?.details
      ? `${install.fix} Or press Retry to try again now.`
      : (install?.fix ?? 'Press Retry if setup seems stuck.'),
    // A restart is the fix for some setups (a service updated by hand); Retry stays beside it.
    buttons: install?.buttons.some((b) => b.kind === 'restart') ? [RESTART, RETRY] : [RETRY],
    ...(install?.details ? { details: install.details } : {}),
  })
}

/** A move refused for something the user must change: in-app, what to change, and the way on. */
function refusalView(status: LocalMachineStatus): View {
  return view('attention', IN_DESKTOP, {
    why: [refusalCause(status.refusal!), inDesktop()],
    fix: 'Once it’s fixed, press Retry, then restart Phosphor. Otherwise Phosphor checks again a day later.',
    buttons: [RETRY, EXPORT],
    details: stepCode(status.failure),
  })
}

function limitsView(status: LocalMachineStatus): View {
  const lines = limitsLines(status.limits!)
  return view('attention', IN_DESKTOP, {
    why: lines.slice(0, 1),
    fix: [...lines.slice(1), 'Then restart Phosphor.'].join(' '),
    buttons: [RESTART],
  })
}

function consentView(status: LocalMachineStatus): View {
  if (status.otherService)
    return view('attention', 'Another Phosphor service has these lanes', {
      why: [otherServiceLine(status.otherService)],
      fix: 'If you stopped it, restart Phosphor. Export diagnostics if you don’t know where it comes from.',
      buttons: [RESTART, EXPORT],
    })
  return view('attention', 'Another Phosphor service is running', {
    why: [`Another Phosphor service already runs lanes on ${localMachineName()}.`],
    fix: `Continue setup to move ${localMachineName()}’s lanes to it, then restart Phosphor. Or stop or uninstall it, then restart Phosphor.`,
    buttons: [act('consent-migration', 'Continue setup')],
  })
}

/** Why This Mac stays in-app when nothing failed. */
function noticeView(notice: NonNullable<LocalMachineStatus['notice']>): View {
  switch (notice) {
    case 'no-bundle':
      return view('ok', IN_DESKTOP, {
        why: [`There is no Phosphor service release for ${localMachineName()} yet. ${inDesktop()}`],
        fix: 'Nothing to do: a later Phosphor update brings the service.',
        buttons: [],
      })
    case 'other-daemon':
      return view('attention', 'Another Phosphor service is running', {
        why: [`Another Phosphor service already runs lanes on ${localMachineName()}.`],
        fix: 'Stop or uninstall it, then restart Phosphor.',
        buttons: [RESTART],
      })
    case 'limits':
      return view('attention', IN_DESKTOP, {
        why: [`${localMachineLabel()}’s lanes exceed what the service can move safely.`],
        fix: 'Archive lanes you no longer need or remove folders from the sidebar, then restart Phosphor.',
        buttons: [RESTART],
      })
    case 'state-folder':
      return view('attention', IN_DESKTOP, {
        why: [
          'The Phosphor service’s state folder must be private and owned by your user, and it isn’t.',
        ],
        fix: 'Make that folder yours and private (no access for other users), then restart Phosphor.',
        buttons: [RESTART],
      })
    case 'dev-build':
      return view('attention', 'This data belongs to the Phosphor service', {
        why: ['A development build doesn’t run lanes over data the Phosphor service owns.'],
        fix: 'Run dev with PHOSPHOR_TEST_USER_DATA set to a folder of its own.',
        buttons: [],
      })
  }
}

/** The move itself, as before: the first state that applies, or null when there is nothing to say. */
export function migrationView(status: LocalMachineStatus): View | null {
  if (status.blocked) return lockedView(status)
  if (status.mode === 'in-app' && status.migration === 'failed' && status.refusal)
    return refusalView(status)
  if (status.notice === 'limits' && status.limits) return limitsView(status)
  if (status.mode === 'in-app' && status.migration === 'committed')
    return view('attention', 'Restart to finish moving lanes', {
      why: [`${localMachineLabel()}’s lanes are ready on the Phosphor service.`],
      fix: `Restart Phosphor to finish setting up ${localMachineName()}.`,
      buttons: [act('restart-to-finish', 'Restart Phosphor')],
    })
  return movingView(status)
}

function movingView(status: LocalMachineStatus): View | null {
  const setup = `Setting up the Phosphor service: ${status.step ?? 'starting'}.`
  switch (status.migration) {
    case 'failed':
      return view('attention', 'Couldn’t move lanes to the Phosphor service', {
        why: [
          `The last attempt stopped${status.failure ? ` at ${status.failure.step}` : ''} before it finished.`,
          ...(status.mode === 'in-app' ? [inDesktop()] : []),
        ],
        fix: `${RETRY_THEN_RESTART} If it fails again, export diagnostics and report it.`,
        buttons: [RETRY, EXPORT],
        details: stepCode(status.failure),
      })
    case 'consent-needed':
      return consentView(status)
    case 'reverted':
      return view('attention', IN_DESKTOP, {
        why: [`The move to the Phosphor service was undone. ${inDesktop()}`],
        fix: RETRY_THEN_RESTART,
        buttons: [RETRY],
      })
    case 'repairing':
      if (status.mode === 'daemon' && status.failure)
        return view('attention', ON_SERVICE, {
          why: [
            `${localMachineLabel()}’s lanes are on the Phosphor service, but Phosphor couldn’t finish moving ${localMachineName()}’s own settings.`,
          ],
          fix: 'Phosphor tries again when it restarts. If it keeps failing, export diagnostics and report it.',
          buttons: [RESTART, EXPORT],
          details: stepCode(status.failure),
        })
      return view('working', 'Moving lanes to the Phosphor service', { why: [setup], buttons: [] })
    case 'running':
      return view('working', 'Moving lanes to the Phosphor service', { why: [setup], buttons: [] })
    default:
      if (status.notice) return noticeView(status.notice)
      if (status.mode !== 'in-app') return null
      return (
        installView(status.install, false) ??
        (status.migration === 'waiting'
          ? view('attention', IN_DESKTOP, {
              why: [
                `${localMachineLabel()} moves its lanes to the Phosphor service the next time Phosphor starts.`,
              ],
              fix: 'Restart Phosphor to move them now.',
              buttons: [RESTART],
            })
          : view('ok', IN_DESKTOP, { why: [inDesktop()], buttons: [] }))
      )
  }
}

/** Daemon mode, service not ready and not locked: lanes wait on the service. */
export function recoveryView(status: LocalMachineStatus): View {
  const unverified = status.service === 'attestation-failed'
  return view('attention', 'Phosphor service unavailable', {
    why: [
      unverified
        ? 'Phosphor could not verify the service it found, so it doesn’t connect to it.'
        : `${localMachineLabel()}’s lanes stay on the service. They reappear when it reconnects.`,
    ],
    fix: unverified
      ? 'Restart Phosphor. If it happens again, report it with phosphor.log.'
      : 'Start the service, or press Retry to reconnect.',
    buttons: [
      ...(status.notice !== 'dev-build' ? [act('start-service', 'Start service')] : []),
      ...(status.ownerKeyAccess ? [] : [{ kind: 'reconnect' } as const]),
      ...(unverified ? [RESTART] : []),
    ],
  })
}

/** Daemon mode with a ready service: nothing to do. */
export function readyView(): View {
  return view('ok', ON_SERVICE, {
    why: [
      `The Phosphor service runs ${localMachineName()}’s lanes, so they keep running when you quit Desktop.`,
    ],
    buttons: [],
  })
}
