import { randomBytes } from 'node:crypto'
import { serve } from '@hono/node-server'
import { createApp } from './app'
import { parseConfig } from './config'
import { RATE_PURPOSE_CAPACITIES, RateLimiter } from './limits'
import { createSupabase } from './supabase'
import { createNativePushSender } from './push/sender'

const config = parseConfig(process.env)
const clock = Date.now
// Provider answers carry a status and Apple's or Google's reason word, never a token.
const push = createNativePushSender(config.push, {
  fetch,
  now: clock,
  log: (fields) =>
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'info',
        event: 'push.provider',
        ...fields,
      }),
    ),
})
const app = createApp({
  config,
  clock,
  random: randomBytes,
  fetch,
  log: (entry) => console.log(JSON.stringify(entry)),
  supabase: createSupabase(config, fetch),
  limits: new RateLimiter(clock, RATE_PURPOSE_CAPACITIES),
  push,
  version: '0.1.0',
})
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(JSON.stringify({ level: 'info', event: 'listening', port: info.port }))
})
let stopping = false
function shutdown() {
  if (stopping) return
  stopping = true
  const deadline = setTimeout(() => {
    if ('closeAllConnections' in server) server.closeAllConnections()
    process.exit(1)
  }, 10_000)
  deadline.unref()
  push.close()
  server.close(() => {
    clearTimeout(deadline)
    process.exit(0)
  })
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
