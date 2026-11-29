/** A presentation projection, not an authorization or transport API. IDs are opaque;
 * lane keys (including for drafts) must be unique across the owner's machines. */
export type Pane = 'Chat' | 'Details' | 'Changes' | 'Files' | 'Artifacts' | 'Subagents' | 'Terminal'
export type Choice = { id: string; name: string }
export interface Selector {
  value?: string
  options: readonly Choice[]
}
/** Stable row IDs persist while a delta or a tool result updates an existing row. */
export interface TranscriptRow {
  id: string
  role: 'user' | 'assistant' | 'tool' | 'thinking' | 'system'
  text: string
  title?: string
  detail?: string
  status?: string
}
export interface LaneFile {
  id: string
  path: string
  text?: string
  revision?: string
}
export interface Artifact {
  id: string
  title: string
  versions: readonly { id: string; source: string }[]
}
export interface Review {
  id: string
  title: string
  detail: string
  canDecide: boolean
}
export interface MobileNotice {
  id: string
  title: string
  detail: string
  laneKey?: string
  reviewId?: string
  machineReview?: Review
  unread: boolean
}
export interface Attachment {
  id: string
  name: string
}
export interface LibraryItem {
  id: string
  title: string
  detail: string
  machineId?: string
  revision?: string
  artifact?: Artifact
  laneKey?: string
}
export interface MobileSetting extends Selector {
  id: string
  title: string
  detail?: string
  machineId?: string
}
export type LaneCommand =
  | { type: 'steer' | 'followUp'; text: string }
  | { type: 'stop' | 'takeControl' | 'releaseControl' }
  | { type: 'model' | 'thinking'; value: string }
  | { type: 'review'; reviewId: string; decision: 'approve' | 'deny' }
  | { type: 'saveFile'; id: string; revision: string; text: string }
  | { type: 'terminalInput'; id: string; input: string }
  | { type: 'openTerminal' }
/** Adapters authorize against the current owner, Host, fence and request IDs at invocation.
 * Reject refusals/unknown outcomes (never replay). Throw MobileActionError only with safe copy. */
export class MobileActionError extends Error {}
export interface MobileActions {
  lane?(key: string, command: LaneCommand): Promise<void>
  /** Read only. Subscribe on navigation; cleanup on leave. Keep callback identity stable. */
  watchLane?(key: string, pane: Pane, itemId?: string): void | (() => void)
  /** Returns an opaque, owner-bound picker handle, not bytes or a file URI. null = cancelled. */
  pickAttachment?(): Promise<Attachment | null>
  watchLibrary?(id: string): void | (() => void)
  watchReviewSurface?(laneKey?: string, reviewId?: string): () => void
  machineDecision?(id: string, approve: boolean): Promise<void>
  markRead?(noticeId: string): Promise<void>
  refresh?(machineId?: string): Promise<void>
  setting?(id: string, value: string, machineId?: string): Promise<void>
  notificationPermission?(): Promise<void>
  signOut?(): Promise<void>
}
export interface Machine {
  id: string
  name: string
  status: string
  online: boolean
  canCreate: boolean
  canAttach?: boolean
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
  messages: readonly TranscriptRow[]
  streaming?: boolean
  /** Every optional action defaults to unavailable. Never infer ownership from board state. */
  commands?: readonly LaneCommand['type'][]
  model?: Selector
  thinking?: Selector
  canAttach?: boolean
  reviews?: readonly Review[]
  files?: readonly LaneFile[]
  artifacts?: readonly Artifact[]
  subagents?: readonly { id: string; title: string; status: string; detail?: string }[]
  terminals?: readonly { id: string; title: string; output: string; canInput: boolean }[]
  paneStatus?: Partial<Record<Pane, string>>
  changes: readonly { path: string; patch: string }[]
}
export const libraryPages = ['Skills', 'Routines', 'Artifacts'] as const
export type LibraryPage = (typeof libraryPages)[number]
export interface MobileData {
  machines: readonly Machine[]
  lanes: readonly Lane[]
  library: Record<LibraryPage, readonly LibraryItem[]>
  libraryStatus?: Partial<Record<LibraryPage, string>>
  notices?: readonly MobileNotice[]
  settings?: readonly MobileSetting[]
  notificationStatus?: string
}
export interface StartLane {
  machineId: string
  folderId: string
  attachments?: readonly Attachment[]
  prompt: string
}
/** The owner publishes the resulting projection. Resolve after acceptance (create returns
 * its new lane key); reject to keep the draft. Remount the shell on owner changes. */
/** inbox is a local tap revision: even a second tap on the open Inbox re-reads pending items. */
export type NavigationHint = { home?: true; key?: string; inbox?: number }

export interface MobileShellProps {
  data: MobileData
  navigationHint?: NavigationHint | null
  contextLabel: string
  contextDescription: string
  actions?: MobileActions
  onSend: (laneKey: string, text: string, attachments?: readonly Attachment[]) => Promise<void>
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
  const eligible = machines.filter((m) => m.online && m.canCreate && m.folders.length)
  return eligible.find((m) => m.id === preferred) ?? eligible[0]
}
