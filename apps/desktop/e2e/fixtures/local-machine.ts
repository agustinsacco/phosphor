import {
  localMachineLabel,
  localMachineName,
} from '../../../../libs/shared/src/local-machine-label'

/**
 * What the app under test calls its own machine. Electron runs on the runner's
 * platform, so CI on Linux reads "This computer" where a Mac reads "This Mac".
 */
export const LOCAL_MACHINE_LABEL = localMachineLabel(process.platform)
/** The same name inside a sentence: "this Mac" or "this computer". */
export const LOCAL_MACHINE_NAME = localMachineName(process.platform)
