/**
 * What Phosphor calls the machine it runs on, in its platform's own word. The
 * one home for it: Desktop main passes `process.platform`, the renderer the
 * bridge's platform, so Linux never reads "This Mac".
 */
export function localMachineLabel(platform: string): 'This Mac' | 'This computer' {
  return platform === 'darwin' ? 'This Mac' : 'This computer'
}

/** The same name inside a sentence: "this Mac" or "this computer". */
export function localMachineName(platform: string): 'this Mac' | 'this computer' {
  return platform === 'darwin' ? 'this Mac' : 'this computer'
}
