import clsx from 'clsx'
import { TooltipButton } from '@/components/Tooltip'

export function NeutralSegmented<T extends string>({
  value,
  options,
  onChange,
  wrap = false,
  disabled = false,
}: {
  value: T
  options: Array<{ id: T; label: string }>
  onChange: (next: T) => void
  wrap?: boolean
  disabled?: boolean
}): React.JSX.Element {
  return (
    <div
      className={clsx(
        'border-border flex shrink-0 overflow-hidden rounded-md border',
        wrap && 'min-w-0 max-w-full flex-wrap',
      )}
    >
      {options.map((option) => (
        <TooltipButton
          key={option.id}
          onClick={() => onChange(option.id)}
          aria-pressed={option.id === value}
          disabled={disabled}
          className={clsx(
            'cursor-pointer px-2.5 py-1 text-base transition-colors disabled:cursor-default disabled:opacity-50',
            option.id === value
              ? 'bg-bg-secondary text-text font-medium'
              : 'text-text-secondary hover:text-text',
          )}
        >
          {option.label}
        </TooltipButton>
      ))}
    </div>
  )
}
