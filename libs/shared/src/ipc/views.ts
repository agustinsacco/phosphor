import type { BrainAccess } from '../brain-access'
import type { LaneReceipt } from '../lane-receipt'
import type { HostCapability } from '../remote-host'
import type {
  RepositorySummary,
  LaneSummary,
  StoppedComposer,
  StreamCursor,
} from '../host-protocol'
import type { ControlErrorCode, MachineView } from '../control-api'
import type { LocalStatus, ServicePauseState } from '../host-protocol-owner'

export type DesktopControlErrorCode = ControlErrorCode | 'signed-out' | 'offline'

export type ControlResult<T> =
  ({ ok: true } & T) | { ok: false; error: { code: DesktopControlErrorCode; message: string } }

/** Parsed session tree (subset of entries) for the tree view. */
export interface SessionTreeEntry {
  id: string
  parentId: string | null
  type: string
  timestamp: string
  messageTimestamp?: number
  role?: string
  preview?: string
  toolName?: string
  targetId?: string
  label?: string
  summary?: string
  name?: string
  /** model_change entries. */
  provider?: string
  modelId?: string
  /** thinking_level_change entries. */
  thinkingLevel?: string
}

export interface SessionTree {
  sessionId: string
  cwd: string
  entries: SessionTreeEntry[]
  leafId: string | null
}

export type HostLaneView = Omit<LaneSummary, 'control' | 'pinned'> & {
  /** Pinned on the Host; `marker` is the Host's explicit marker choice. */
  pinned?: boolean
  stoppedComposer?: StoppedComposer
  control: {
    fence: number
    controller: { label: string; connected: boolean; self: boolean } | null
  }
}

export interface HostConnectionView {
  /** Opaque main-owned transport incarnation, independent of the Host runtime epoch. */
  connectionToken: string
  state:
    | 'down'
    | 'no-address'
    | 'connecting'
    | 'ready'
    | 'reconnecting'
    | 'wrong-machine'
    | 'unsupported'
    | 'signed-out'
  hostVersion?: string
  /** Host supports settings before this client requests configuration authority. */
  configurationSupported?: boolean
  /** Host opens shells in its account's home folder, outside any lane. */
  machineShell?: boolean
  /** Host keeps lane pins and markers, so every client shows the same ones. */
  laneMarks?: boolean
  laneRename?: boolean
  partialModels?: boolean
  warmOnOpen?: boolean
  laneArchive?: boolean
  /** Host can send and receive lanes (`laneTransfer.*`). */
  laneTransfer?: boolean
  /** Host serves raw file bytes (`files.readBytes`): downloads and media previews. */
  fileBytes?: boolean
  /** Host reads PRs by number (`github.prSummaries`, `github.prDetail`) and sends lane PR signals. */
  prStatus?: boolean
  /** Host sends Web Push; its VAPID public key, which a browser subscribes with. */
  webPushKey?: string
  /** Browser only: whether this device's push subscription is registered with the Host. */
  pushRegistration?: 'registered' | 'failed'
  /** Host reads a lane's file again after Track or Hide, so its summary shows the write. */
  prTracking?: boolean
  /** This Mac's own daemon over its local socket, not a Host reached over the tailnet. */
  local?: true
  /** The enrolled Host id when `local` and enrolled; grants and `machine` principals use it. */
  enrolledHostId?: string
  /**
   * Only on a `local` enrolled connection: the directory's record for `enrolledHostId`.
   * Main hides that record from `control:machines`, so This Mac is listed once.
   */
  directoryRecord?: MachineView
  /** Host serves agent-control catalog ops (`ops.run`). */
  ops?: boolean
  /** Only on a `local` connection: the daemon admitted this client as its owner. */
  ownerLocal?: boolean
  /** Host serves lane tree, label, jump, fork, clone and rewind as ops. */
  laneEditing?: boolean
  laneContext?: boolean
  laneReload?: boolean
  sandboxes?: boolean
  folderDirectives?: boolean
  configFiles?: boolean
  /** Host pages its folder and lane lists past the single-frame caps. */
  pagedLanes?: boolean
  brain?: boolean
  brainAccess?: readonly BrainAccess[]
  capabilities: HostCapability[]
  repositories: RepositorySummary[]
  lanes: HostLaneView[]
  cursor?: StreamCursor
  lastError?: string
}

export type HostsSnapshot = Record<string, HostConnectionView>

/** Who runs This Mac's lanes: Desktop itself, or the local Phosphor service (daemon). */
export type LocalRuntimeMode = 'in-app' | 'daemon'

/** This Mac's runtime, its one-time move to the Phosphor service and that service's health. */
export interface LocalMachineStatus {
  /** Local-only launch decision, independent of which runtime owns lanes. */
  brainOwner?: 'desktop' | 'host' | 'moving'
  mode: LocalRuntimeMode
  /**
   * `repairing` in daemon mode with a `failure`: the commit landed but a
   * post-commit step (device re-key, quarantine) is pending; the next launch replays it.
   */
  migration:
    | 'not-needed'
    | 'waiting'
    | 'running'
    | 'failed'
    | 'committed'
    | 'repairing'
    | 'reverted'
    | 'consent-needed'
  /** The migration step running or last run. */
  step?: string
  failure?: { step: string; code: string }
  service?: 'ready' | 'connecting' | 'down' | 'attestation-failed'
  serviceVersion?: string
  /** The system store may be prompting, or opening the sealed key failed. */
  ownerKeyAccess?: 'checking' | 'unavailable'
  pause?: ServicePauseState
  lastUpdate?: LocalStatus['lastUpdate']
  /**
   * Why This Mac stays in-app: `no-bundle` (no service build for this Mac),
   * `limits` (a preflight that cannot page), `other-daemon` (a service Desktop
   * did not set up), `state-folder` (the service's state folder is not a
   * private folder of this user), `dev-build` (an unpackaged build over data
   * that belongs to the service).
   */
  notice?: 'no-bundle' | 'limits' | 'other-daemon' | 'state-folder' | 'dev-build'
  /**
   * While in-app: the Phosphor service install Desktop runs in the background, so a setup that
   * cannot finish says why. `detail` is the installer's own text; `version` the release.
   */
  install?: LocalServiceInstall
  /**
   * Packaged builds only: This Mac is locked (daemon mode, no in-app lanes)
   * until its lanes move to the Phosphor service. Absent otherwise.
   */
  blocked?: LocalMachineBlock
  /**
   * With `notice: 'limits'`: This Mac's folder and lane counts and the service's
   * limits. It keeps running in-app; the next launch under the limits moves it.
   */
  limits?: LocalMachineLimits
  /**
   * With `migration: 'failed'` in-app: what the last move refused and what it
   * names (folders, repositories, files), so the notice says what to change.
   */
  refusal?: LocalMachineRefusal
  /**
   * In-app with `consent-needed` under the locked policy (packaged builds, or
   * the gated e2e hook): Desktop starts, resumes and edits no lane the service
   * may own until the merge question is answered and Phosphor restarts.
   */
  readOnly?: true
  /**
   * With `readOnly`: the owner lock is held by a service Desktop's own
   * service did not prove it is, so **Continue setup** cannot release it.
   * `pid` and `role` (the program its lock record names) when the record reads.
   */
  otherService?: { pid?: number; role?: string }
}

export interface LocalMachineRefusal {
  /** The journal's failure code (`folder-spellings`, `incomplete-worktrees`, `budget`, …). */
  code: string
  /** The folders, repositories or files it names; at most 20. */
  items?: string[]
  /** How many there were, when that is the point. */
  count?: number
}

export interface LocalMachineLimits {
  folders: number
  lanes: number
  maxFolders: number
  maxLanes: number
}

export interface LocalMachineBlock {
  /**
   * `setup`: the service is not set up and in standby yet; `unsupported`: no
   * service location for this computer.
   */
  reason: 'setup' | 'unsupported'
  /** Transcripts in Desktop's folders waiting to move, when counted. */
  waitingLanes?: number
}

export interface LocalServiceInstall {
  state: 'checking' | 'installing' | 'waiting' | 'blocked' | 'failed' | 'installed'
  /** While installing: downloading the release, or running its setup. */
  step?: 'download' | 'setup'
  version?: string
  /**
   * The newest release Desktop's signed manifest offers, when it is newer than
   * `version`: an installed service Desktop kept, or one that must update first.
   */
  latest?: string
  detail?: string
}

/** A button on This Mac's runtime card; main decides what is legal now. */
export type LocalMachineAction =
  | 'retry-migration'
  | 'retry-owner-key'
  | 'consent-migration'
  | 'restart-to-finish'
  | 'start-service'
  | 'update-service'
  | 'update-abort-now'
  | 'update-cancel'
  | 'export-diagnostics'

/**
 * One line of Desktop's remote traffic log (`hosts:traffic`): what crossed the
 * wire and when, never what it said. Kinds, method names, ids, sizes, timings
 * and error codes only; no payload, grant or terminal input is ever recorded.
 */
export interface TrafficEntry {
  /** Monotonic within this app run; the poll cursor. */
  seq: number
  /** Epoch milliseconds. */
  at: number
  peer: 'control' | 'host'
  hostId?: string
  /** `call` is one request and its reply; `state` is a lifecycle change, not a frame. */
  direction: 'out' | 'in' | 'call' | 'state'
  kind: string
  detail?: string
  bytes?: number
  ms?: number
  outcome?: 'ok' | 'error'
  code?: string
}

export interface TrafficPage {
  entries: TrafficEntry[]
  /** Newest seq recorded so far: pass it back as `after`. */
  last: number
  /** True when entries after `after` were dropped before this read. */
  gap: boolean
}

/** A new lane on a Host (11). The Host picks the folder; never a path from here. */
export interface RemoteLaneCreate {
  repositoryId: string
  worktree?: { branch: string; fresh?: true }
  name?: string
  provider?: string
  model?: string
  thinkingLevel?: string
  /** One-time starting Claude account; only for a Host whose providers carry `startAccount`. */
  claudeAccountId?: string
}

/** How far one `hosts:fileDownload` has got, pushed while it runs. */
export interface FileDownloadProgress {
  id: string
  received: number
  size: number
}

/** An attention event from any Host, for in-app and OS notifications (49). */
export interface HostAttention {
  receipt?: LaneReceipt
  hostId: string
  laneId: string
  kind: 'finished' | 'needs-input' | 'failed' | 'routine'
  title: string
  at: string
}
