'use strict'

// Select the ops-capable RPC stub in disposable Host processes only.
const namesHandoff =
  process.argv.includes('-p') &&
  process.argv.some(
    (arg) =>
      arg.startsWith('You name coding sessions.') &&
      arg.endsWith('\nThe request:\nWrite the handoff summary & include the literal <example>'),
  )
if (process.argv.includes('--version')) process.stdout.write('1.2.0\n')
else if (namesHandoff) process.stdout.write('Agent Handoff Title\n')
else {
  process.env.PHOSPHOR_E2E_OPS = '1'
  require('./pi-stub.cjs')
}
