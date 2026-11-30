import { useLocalServiceStatus } from '@/features/updates/useLocalServiceStatus'
import {
  consentLine,
  lockedHeadline,
  limitsLines,
  lockedReasonLine,
  otherServiceLine,
  refusalLines,
  waitingLanesLine,
} from '@/lib/localMachineNotice'
import { localMachineLabel } from '@/lib/localMachine'
import { usePlatform } from '@/platform/Platform'

/** This Mac's move notice on the home screen; Settings → Advanced has the actions. */
function Notice() {
  const { status } = useLocalServiceStatus()
  const lines = !status
    ? []
    : status.blocked
      ? [lockedHeadline(), waitingLanesLine(status), lockedReasonLine(status)]
      : status.notice === 'limits' && status.limits
        ? limitsLines(status.limits)
        : status.mode === 'in-app' && status.migration === 'failed' && status.refusal
          ? refusalLines(status.refusal)
          : status.mode === 'in-app' && status.migration === 'consent-needed'
            ? [status.otherService ? otherServiceLine(status.otherService) : consentLine()]
            : []
  const shown = lines.filter((line): line is string => !!line)
  if (!shown.length) return null
  return (
    <section
      role="status"
      aria-label={`${localMachineLabel()}’s move`}
      className="border-border bg-bg-secondary mx-auto mt-4 w-full max-w-3xl space-y-1 rounded-md border px-4 py-3 text-sm"
    >
      {shown.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <p className="text-text-secondary">Details and Retry are in Settings → Advanced.</p>
    </section>
  )
}

export function LocalMachineNotice() {
  const platform = usePlatform()
  if (!platform.localLanes || !window.phosphor?.onLocalMachineChanged) return null
  return <Notice />
}
