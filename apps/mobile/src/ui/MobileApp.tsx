import { useRef, useState } from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { MobileShell } from './MobileShell'
import { createFixtureLane, fixtureData } from './fixture'
import type { StartLane } from './model'

/** Standalone entry. The fixture never contacts a Host or manufactures an agent reply. */
export default function MobileApp() {
  const [data, setData] = useState(fixtureData)
  const sequence = useRef(0)
  async function create(input: StartLane) {
    const lane = createFixtureLane(input, `sample-${++sequence.current}`)
    setData((d) => ({ ...d, lanes: [lane, ...d.lanes] }))
    return lane.key
  }
  async function send(key: string, text: string) {
    const message = { id: `message-${++sequence.current}`, role: 'user' as const, text }
    const updatedAt = Date.now()
    setData((d) => ({
      ...d,
      lanes: d.lanes.map((l) =>
        l.key === key ? { ...l, updatedAt, messages: [...l.messages, message] } : l,
      ),
    }))
  }
  return (
    <SafeAreaProvider>
      <MobileShell
        data={data}
        onCreate={create}
        onSend={send}
        contextLabel="Local preview"
        contextDescription="Sample machines and lanes. Messages and changes stay in memory. No Host is connected and no agent is running."
      />
    </SafeAreaProvider>
  )
}
