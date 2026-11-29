/** A presentation projection, not an authorization or transport API. IDs are opaque;
 * lane keys (including for drafts) must be unique across the owner's machines. */
export interface Machine {
  id: string
  name: string
  status: string
  online: boolean
  canCreate: boolean
  folders: readonly { id: string; name: string }[]
}
export interface Lane {
  key: string
  machineId: string
  folderId: string
  title: string
  state: 'attention' | 'working' | 'recent'
  subtitle: string
  updatedAt: number
  access: string
  canSend: boolean
  messages: readonly { id: string; role: 'user' | 'assistant'; text: string }[]
  changes: readonly { path: string; patch: string }[]
}
export const libraryPages = ['Skills', 'Routines', 'Artifacts'] as const
export type LibraryPage = (typeof libraryPages)[number]
export interface MobileData {
  machines: readonly Machine[]
  lanes: readonly Lane[]
  library: Record<LibraryPage, readonly { id: string; title: string; detail: string }[]>
}
export interface StartLane {
  machineId: string
  folderId: string
  prompt: string
}
/** The owner publishes the resulting projection. Resolve after acceptance (create returns
 * its new lane key); reject to keep the draft. Remount the shell on owner changes. */
export interface MobileShellProps {
  data: MobileData
  contextLabel: string
  contextDescription: string
  onSend: (laneKey: string, text: string) => Promise<void>
  onCreate: (input: StartLane) => Promise<string>
}
export function homeSections(lanes: readonly Lane[]) {
  const sorted = [...lanes].sort((a, b) => b.updatedAt - a.updatedAt)
  return [
    { title: 'Needs you', lanes: sorted.filter((l) => l.state === 'attention') },
    { title: 'Working', lanes: sorted.filter((l) => l.state === 'working') },
    { title: 'Recent', lanes: sorted.filter((l) => l.state === 'recent').slice(0, 8) },
  ].filter((group) => group.lanes.length)
}
export function startingMachine(machines: readonly Machine[], preferred?: string) {
  const eligible = machines.filter((m) => m.canCreate && m.folders.length)
  return eligible.find((m) => m.id === preferred) ?? eligible[0]
}
