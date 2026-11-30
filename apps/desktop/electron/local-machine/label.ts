import { localMachineLabel, localMachineName } from '@phosphor/shared/local-machine-label'

/** What main calls its own machine in user-facing text: never "This Mac" off macOS. */
export const LOCAL_MACHINE_LABEL = localMachineLabel(process.platform)
/** The same name inside a sentence. */
export const LOCAL_MACHINE_NAME = localMachineName(process.platform)
