import type { Judged } from './judge'

export function jobStartedText(j: Judged, jobId: string) {
  // Only the first sentence belongs in the result; later ones are usage notes.
  const summary = j.spec.summary.split('. ')[0]!.replace(/\.$/, '')
  const started = j.spec.name === 'lane.create' ? 'Started lane creation' : `Started: ${summary}`
  // A routed job lives on this machine, so the caller must repeat its --host.
  const where = j.principal.kind === 'machine' ? ' (with the same --host)' : ''
  return `${started}. Check it with: phosphor job status ${jobId}${where}`
}
