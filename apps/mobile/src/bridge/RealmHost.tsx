import {
  decodeRealmMessage,
  type BridgeDecode,
  type NativeToRealm,
  type RealmToNative,
} from '@phosphor/shared/mobile-bridge'
import { requireNativeModule, requireNativeView } from 'expo'
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  type Ref,
  type RefObject,
} from 'react'
import { BackHandler, Platform, type ViewProps } from 'react-native'

type RealmState = 'loading' | 'unavailable' | 'terminated' | 'stalled'
export type RealmHostHandle = {
  send(message: NativeToRealm): Promise<boolean>
  /** Already-serialized `NativeToRealm` text (the broker's own encoding), sent as is. */
  post(text: string): Promise<boolean>
}
type NativeViewHandle = { send(text: string): Promise<boolean> }

type NativeProps = ViewProps & {
  ref?: Ref<NativeViewHandle>
  onRealmMessage(event: { nativeEvent: { text: string } | { tooLarge: true } }): void
  onRealmState(event: { nativeEvent: { state: Exclude<RealmState, 'stalled'> } }): void
}

const NativeRealm = requireNativeView<NativeProps>('PhosphorWebView')

/**
 * Deletes the realm's page storage (DOM storage, IndexedDB, cookies, caches) from the native
 * WebView data store. Call it with no realm view mounted, so no page writes behind it.
 */
export function clearRealmStorage(): Promise<void> {
  return requireNativeModule<{ clearStorage(): Promise<void> }>('PhosphorWebView').clearStorage()
}

type RealmHostProps = ViewProps & {
  ref?: Ref<RealmHostHandle>
  /** Return true only after the broker accepts the document, epoch and seq. */
  onMessage(message: RealmToNative): boolean
  onWireError(reason: Extract<BridgeDecode<never>, { ok: false }>['reason']): void
  onState(state: RealmState): void
  /** Supply the next broker-stamped message; undefined leaves Back to Android. */
  onBackRequest(): Extract<NativeToRealm, { type: 'back' }> | undefined
}

function useRealmBack(
  native: RefObject<NativeViewHandle | null>,
  onBackRequest: RealmHostProps['onBackRequest'],
  onState: RealmHostProps['onState'],
) {
  const pending = useRef<{
    message: NonNullable<ReturnType<typeof onBackRequest>>
    timer: ReturnType<typeof setTimeout>
  } | null>(null)
  const clearBack = () => {
    if (pending.current) clearTimeout(pending.current.timer)
    pending.current = null
  }
  const reportStalled = useEffectEvent(() => onState('stalled'))
  const back = useEffectEvent(() => {
    if (pending.current) return true
    const view = native.current
    const message = onBackRequest()
    if (!message || !view) return false
    const stalled = () => {
      if (pending.current?.message !== message) return
      clearBack()
      reportStalled()
    }
    pending.current = { message, timer: setTimeout(stalled, 1000) }
    view
      .send(JSON.stringify(message))
      .then((sent) => {
        if (!sent) stalled()
      })
      .catch(stalled)
    return true
  })
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', back)
    return () => {
      subscription.remove()
      clearBack()
    }
  }, [])

  /**
   * The page answered this Back: it is alive, so the Back is settled. Only a reply the broker
   * admitted at the request's own epoch may exit; one across a lifecycle fence (refused at the
   * old epoch, or stamped with the new one) cancels the Back instead.
   */
  function reply(message: Extract<RealmToNative, { type: 'back.result' }>, admitted: boolean) {
    const request = pending.current?.message
    if (request?.seq !== message.replyTo || request.document !== message.document) return
    clearBack()
    if (admitted && request.epoch === message.epoch && !message.handled) BackHandler.exitApp()
  }

  return { clearBack, reply }
}

export function RealmHost({
  ref,
  onMessage,
  onWireError,
  onState,
  onBackRequest,
  ...props
}: RealmHostProps) {
  const native = useRef<NativeViewHandle>(null)
  const { clearBack, reply } = useRealmBack(native, onBackRequest, onState)
  useImperativeHandle(
    ref,
    () => ({
      async send(message) {
        return (await native.current?.send(JSON.stringify(message))) ?? false
      },
      async post(text) {
        return (await native.current?.send(text)) ?? false
      },
    }),
    [],
  )

  function receive(raw: string) {
    const decoded = decodeRealmMessage(raw)
    if (!decoded.ok) return onWireError(decoded.reason)
    const message = decoded.message
    const admitted = onMessage(message)
    if (message.type === 'back.result') reply(message, admitted)
  }

  return (
    <NativeRealm
      {...props}
      ref={native}
      onRealmMessage={({ nativeEvent }) => {
        if ('tooLarge' in nativeEvent) onWireError('too-large')
        else receive(nativeEvent.text)
      }}
      onRealmState={(event) => {
        clearBack()
        onState(event.nativeEvent.state)
      }}
    />
  )
}
