import { StartModelPicker } from './StartModelPicker'
import { useLocalStartModel } from './useLocalStartModel'
import { CLAUDE_CLI_PROVIDER, localStartTargets, useStartAccounts } from './startAccounts'

/** This Mac's new-lane model picker: pi's catalogue and defaults, or the draft's own model. */
export function HomeModelPicker({
  draftKey,
  ...props
}: Parameters<typeof useLocalStartModel>[0] & { draftKey: string }): React.JSX.Element {
  const source = useLocalStartModel(props)
  const claude = source.current?.provider === CLAUDE_CLI_PROVIDER
  const account = useStartAccounts(draftKey, 'home', claude ? localStartTargets : null)
  return <StartModelPicker source={source} account={account} />
}
