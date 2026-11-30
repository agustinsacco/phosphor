import type { useRemoteModel } from '@/features/machines/useRemoteModel'
import { usePlatform } from '@/platform/Platform'
import { Button } from '@/components/form'

export function StartModelStatus({ selection }: { selection: ReturnType<typeof useRemoteModel> }) {
  const { machineSettings } = usePlatform()
  return (
    <div className="start-model-status">
      <p role="status">
        {selection.hint}
        {selection.missingModel &&
          !machineSettings &&
          ' Sign in to a model on the Host, then retry.'}
      </p>
      {selection.canRetry && <Button onClick={() => void selection.retry()}>Retry models</Button>}
    </div>
  )
}
