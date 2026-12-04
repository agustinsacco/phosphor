import { useCompactPresentation, usePlatform } from '@/platform/Platform'
import { supportedThinkingLevels } from '@shared/thinking'
import { useSignInAction } from '@/features/chat/useSignInAction'
import { StartModelPicker, type StartModelSource } from '@/features/home/StartModelPicker'
import type { StartAccountSource } from '@/features/home/StartAccountPicker'
import type { useRemoteModel } from './useRemoteModel'

type HostModelSelection = ReturnType<typeof useRemoteModel>

/** A Host's new-lane model picker: its catalogue, with the picks remembered for it. */
export function RemoteModelPicker({
  selection,
  account,
}: {
  selection: HostModelSelection
  account?: StartAccountSource
}): React.JSX.Element {
  const signIn = useSignInAction(selection.hostId)
  const compact = useCompactPresentation()
  const { machineSettings } = usePlatform()
  const source = hostStartModel(selection, signIn)
  if (compact && !machineSettings)
    source.actions = source.actions.filter((action) => action !== signIn)
  if (compact && !selection.model) source.chip = { ...source.chip, text: 'Model' }
  return <StartModelPicker source={source} {...(account ? { account } : {})} />
}

/** Sign in goes where the chat's sign-in remedy goes: Settings → Accounts for the Host. */
function hostStartModel(
  selection: HostModelSelection,
  signIn: StartModelSource['actions'][number],
): StartModelSource {
  const { model } = selection
  const actions: StartModelSource['actions'] = []
  const retry = () => void selection.retry()
  if (selection.canRetry) actions.push({ label: 'Retry models', run: retry })
  if (selection.missingModel) actions.push(signIn)
  return {
    testIdPrefix: 'remote',
    models: selection.models,
    current: model,
    chip: model
      ? {
          text: model.name,
          tone: selection.degraded ? 'warning' : 'normal',
          title: `${model.name} · ${selection.explanation}`,
        }
      : { text: selection.hint, tone: 'muted', title: selection.hint },
    loading: selection.loading,
    levels: model ? supportedThinkingLevels(model) : [],
    thinking: selection.thinking,
    choose: selection.choose,
    setThinking: selection.setThinking,
    menu: {
      emptyText: selection.hint,
      error: selection.error,
      ...(selection.error && selection.canRetry && { onRetry: retry }),
      unavailable: selection.unavailable,
      notice: selection.degraded
        ? 'Showing configured models while pi’s full catalogue is unavailable. Retrying…'
        : undefined,
    },
    actions,
  }
}
