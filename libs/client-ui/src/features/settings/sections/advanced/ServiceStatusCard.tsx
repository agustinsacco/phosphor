import clsx from 'clsx'
import type { ReactNode } from 'react'
import type { LocalMachineStatus } from '@phosphor/shared/ipc'
import { TooltipSummary } from '@/components/Tooltip'
import type { ServiceCardButton, ServiceCardPart, ServiceCardView } from './localServiceCard'

const TONE_DOT: Record<ServiceCardView['tone'], string> = {
  ok: 'bg-success',
  working: 'bg-accent',
  attention: 'bg-warning',
}

export interface ServiceVersions {
  /** This Desktop's version; null until `app:about` answers, undefined where it has none. */
  desktop?: string | null
  service?: string
  /** The newest service release the service reports, when it is newer. */
  latest?: string
}

/** Desktop, the installed service and the latest release, flagging a service that is out of date. */
export function serviceVersions(
  status: LocalMachineStatus,
  desktop: string | null | undefined,
  latest: string | undefined,
): ServiceVersions {
  const installed =
    status.mode === 'in-app' && status.install?.state === 'installed'
      ? status.install.version
      : undefined
  const service =
    status.serviceVersion ?? installed ?? (status.mode === 'daemon' ? 'Unknown' : undefined)
  return { desktop, service, latest: latest && latest !== service ? latest : undefined }
}

function Versions({ versions }: { versions: ServiceVersions }) {
  const rows: [string, ReactNode][] = [
    ...(versions.desktop !== undefined
      ? [['Desktop', versions.desktop ?? 'Checking…'] as [string, ReactNode]]
      : []),
    ['Phosphor service', versions.service ?? 'Not installed'],
  ]
  if (versions.latest)
    rows.push([
      'Latest service',
      <span key="latest" className="text-warning">
        {versions.latest} · update available under Software
      </span>,
    ])
  return (
    <dl className="text-text-secondary grid grid-cols-[max-content_1fr] gap-x-4 gap-y-0.5 text-sm">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt>{term}</dt>
          <dd className="font-mono">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Part({
  part,
  button,
}: {
  part: ServiceCardPart
  button: (b: ServiceCardButton) => ReactNode
}) {
  return (
    <>
      {part.why.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {part.fix && <p className="text-text-secondary">{part.fix}</p>}
      {part.buttons.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">{part.buttons.map(button)}</div>
      )}
      {part.details && (
        <details className="text-text-secondary text-sm">
          <TooltipSummary>Details</TooltipSummary>
          {part.details.step}: {part.details.code}
        </details>
      )}
    </>
  )
}

/** One status card: headline, why, what to do, versions and the buttons that do it. */
export function ServiceStatusCard({
  view,
  extra,
  versions,
  button,
  children,
}: {
  view: ServiceCardView
  /** A second state at the same time (the service is down while a repair waits). */
  extra?: ServiceCardPart | null
  versions: ServiceVersions
  button: (b: ServiceCardButton) => ReactNode
  children?: ReactNode
}) {
  return (
    <div
      data-testid="local-service-card"
      data-tone={view.tone}
      className="border-border bg-bg-secondary/40 space-y-2 rounded-md border px-4 py-3"
    >
      <p role="status" className="flex items-center gap-2 font-medium">
        <span
          aria-hidden="true"
          className={clsx('h-2 w-2 shrink-0 rounded-full', TONE_DOT[view.tone])}
        />
        {view.headline}
      </p>
      <Part part={view} button={button} />
      {extra && <Part part={extra} button={button} />}
      {children}
      <Versions versions={versions} />
    </div>
  )
}
