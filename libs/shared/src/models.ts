/** App-level domain declarations; import this facade from app code. */
export { isPiTooOld, MIN_PI_VERSION, MIN_CLAUDE_CONTEXT_VERSION } from './models/sessions'
export {
  CLAUDE_PROVIDER_PACKAGE,
  claudeContextProviderShortfall,
  claudeProviderState,
} from './models/claude-provider'
export type {
  PiHealth,
  WorkspaceInfo,
  SandboxInfo,
  CreateSessionOptions,
  LiveSessionInfo,
  SessionPush,
  SessionMeta,
  SessionScanStatus,
  WorkspaceSessionStats,
  WorktreeRecovery,
  WorktreeRecreateSource,
} from './models/sessions'
export type {
  GitInfo,
  WorktreeInfo,
  BranchInfo,
  AddWorktreeBranch,
  StartPoint,
  LaneWorktreeRequest,
  LaneWorktreeResult,
  FetchResult,
  PullResult,
  UpdateFromMainResult,
  CheckoutResult,
  GhChecks,
  GhPrReadOptions,
  GhPrFailure,
  GhBranchCoverage,
  GhRepoPullRequests,
  GhPullRequest,
} from './models/git'
export type {
  GhPrAnnotation,
  GhPrCheck,
  GhPrCheckDetail,
  GhPrCheckState,
  GhPrDetail,
  GhPrEvent,
  GhPrEventKind,
  GhPrKey,
  GhPrRead,
  GhPrRef,
  GhPrReviewer,
  GhPrSummary,
  GhPrSummaryOptions,
  GhPrThread,
  LanePrSignals,
} from './models/pull-requests'
export type { DirEntry, FileContent, OpenInDefaultAppResult } from './models/files'
export type {
  ConfigFileHealth,
  AgentSettingsHealth,
  AboutInfo,
  SaveDialogOptions,
  PiResources,
  PiPackageResources,
  PiPackageEntry,
  PackageJobAction,
  UpdatePhase,
  UpdateState,
} from './models/platform'
export { DEFAULT_CLAUDE_ACCOUNT_PREFS } from './models/providers'
export type {
  ClaudeAuthStatus,
  ClaudeStatus,
  PlanUsageWindow,
  ClaudeUsageWindow,
  CodexUsageResult,
  ClaudeUsageSnapshot,
  ClaudeAccount,
  ClaudeRoutingMode,
  ClaudeAccountPrefs,
  ClaudeAccountView,
  ClaudeSessionAccount,
  ClaudeAccountSessions,
  ClaudeAccountsResult,
  ClaudeUsageError,
  ClaudeUsageSnapshotResult,
} from './models/providers'
export type {
  ClaudeLoginState,
  LoginProviderId,
  ConnectorAuthState,
  ConnectorAuthPush,
  LoginFlowState,
  SubscriptionProvider,
  SubscriptionProviderStatus,
} from './models/auth'
export { UI_SCALE_MIN, UI_SCALE_MAX, clampUiScale, DEFAULT_FONT_PREFS } from './models/appearance'
export type { ThemePreference, FontPrefs } from './models/appearance'
export {
  LANE_PREF_LIMITS,
  DEFAULT_LANE_PREFS,
  FINISH_SOUNDS,
  normalizeLanePrefs,
  DEFAULT_WORKTREE_PREFS,
} from './models/lanes'
export type { FinishSound, LanePrefs, WorktreePrefs } from './models/lanes'
export { DEFAULT_MAINTENANCE_PREFS } from './models/maintenance'
export type {
  MaintenancePrefs,
  ReclaimHoldReason,
  ReclaimHold,
  ReclaimCandidate,
  MaintenanceReport,
} from './models/maintenance'
export { MAX_DRAFTS, MAX_DRAFT_BLOB_BYTES } from './models/drafts'
export type {
  DraftAttachment,
  ComposerDraftRecord,
  RecoveredDraftResult,
  RecoveredDraftView,
  RecoveredDrafts,
} from './models/drafts'
export {
  AGENT_DIRECTIVE_KEYS,
  DEFAULT_AGENT_DIRECTIVES,
  normalizeAgentDirectives,
} from './models/directives'
export type { AgentDirectivePrefs } from './models/directives'
export { DEFAULT_HEADROOM_PREFS } from './models/optimization'
export type {
  HeadroomPrefs,
  HeadroomStatus,
  AdvisorFinding,
  LaneSavings,
  OptimizationStats,
} from './models/optimization'
export { MAX_RECENT_MODELS, DEFAULT_MODEL_PICKS, DEFAULT_APP_PREFS } from './models/prefs'
export type { AppPrefs, ModelPicks } from './models/prefs'
