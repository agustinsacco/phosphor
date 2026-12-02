import type { OpsRunRequest } from '@phosphor/shared/host-protocol-ops'
import type { CatalogSpec } from '@phosphor/shared/ops-catalog'
import { validateOpArgs } from '@phosphor/shared/ops-cli'
import type { LaneFacts, OpPrincipal } from './types'

function missingLaneArg(spec: CatalogSpec, request: OpsRunRequest) {
  const key = spec.selfDefault
  return key !== undefined && request.args[key] === undefined ? key : undefined
}

export function explicitLaneRequired(spec: CatalogSpec, request: OpsRunRequest) {
  const key = missingLaneArg(spec, request)
  return key === undefined ? null : `Missing argument: ${key} (expected a lane ref).`
}

export function validateLocalLaneArgs(
  spec: CatalogSpec,
  request: OpsRunRequest,
  principal: OpPrincipal,
) {
  return (
    validateOpArgs(spec, request.args) ??
    (principal.kind === 'agent' ? null : explicitLaneRequired(spec, request))
  )
}

/** Use the resolved ref for execution, approval, audit and Undo, not just for lookup. */
export function withSelfDefault(spec: CatalogSpec, request: OpsRunRequest, lane?: LaneFacts) {
  const key = missingLaneArg(spec, request)
  return key === undefined || !lane
    ? request
    : { ...request, args: { ...request.args, [key]: lane.ref } }
}
