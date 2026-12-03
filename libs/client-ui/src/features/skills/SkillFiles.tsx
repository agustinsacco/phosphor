import clsx from 'clsx'
import { TooltipButton } from '@/components/Tooltip'
import { formatBytes, formatCount } from '@/lib/format'
import { hostIdOfPath } from '@phosphor/shared/remote-host'
import { SKILL_FILES_LIMIT, type ResolvedSkill, type SkillFileEntry } from '@shared/skills'
import { skillFileRows } from './skillFileRows'

const indent = (depth: number): React.CSSProperties => ({ paddingLeft: 6 + depth * 14 })

/**
 * Where the skill lives and what it holds: `~/.pi/agent/skills/x · 3 files · 12.4 KB`. A Host
 * skill shows no path, because Hosts keep their paths to themselves.
 */
export function SkillFolderLine({ skill }: { skill: ResolvedSkill }): React.JSX.Element {
  const folder = hostIdOfPath(skill.dir) ? null : skill.dir
  const contents =
    skill.files.length > 0 &&
    `${formatCount(skill.files.length, 'file')} · ${formatBytes(skill.totalSize)}`
  return (
    <div
      className="text-text-tertiary truncate pt-0.5 font-mono text-xs"
      data-tooltip={folder ?? undefined}
    >
      {[folder, contents].filter(Boolean).join(' · ')}
    </div>
  )
}

/** The skill's files as a tree, each opening in the viewer. */
export function SkillFileTree({
  files,
  current,
  onOpen,
}: {
  files: SkillFileEntry[]
  current: string
  onOpen: (path: string) => void
}): React.JSX.Element {
  if (files.length === 0)
    return (
      <p className="text-text-tertiary text-sm">
        This machine did not send this skill's file list. Older Phosphor Hosts never do, and a Host
        leaves lists out once they pass 4 MiB in one answer.
      </p>
    )
  return (
    <div className="space-y-0.5">
      {skillFileRows(files).map((row) =>
        row.kind === 'folder' ? (
          <div
            key={`folder:${row.path}`}
            style={indent(row.depth)}
            className="text-text-secondary flex justify-between py-0.5 pr-1.5 font-mono text-sm"
          >
            <span className="truncate">{row.name}/</span>
            <span className="text-text-tertiary shrink-0 pl-3">
              {formatCount(row.files, 'file')} · {formatBytes(row.size)}
            </span>
          </div>
        ) : (
          <TooltipButton
            key={row.path}
            aria-label={row.path}
            aria-current={row.path === current || undefined}
            onClick={() => onOpen(row.path)}
            style={indent(row.depth)}
            className={clsx(
              'hover:bg-bg-secondary flex w-full cursor-pointer justify-between rounded py-0.5 pr-1.5 text-left font-mono text-sm',
              row.path === current && 'bg-bg-secondary',
            )}
          >
            <span className="truncate">{row.name}</span>
            <span className="text-text-tertiary shrink-0 pl-3">{formatBytes(row.size)}</span>
          </TooltipButton>
        ),
      )}
      {files.length >= SKILL_FILES_LIMIT && (
        <p className="text-text-tertiary pt-1 text-sm">
          Showing the first {SKILL_FILES_LIMIT} files.
        </p>
      )}
    </div>
  )
}
