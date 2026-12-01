import { createContext } from 'react'

/** Shell actions that can take the place of an otherwise empty page action slot. */
export const PageHeaderActions = createContext<React.ReactNode>(null)
