import { createServer, type UserConfig, type ViteDevServer } from 'vite'

export type RealmTestServer = ViteDevServer

/** Use the same Vite installation as the config factory in resolver tests. */
export const createRealmTestServer = (config: UserConfig) =>
  createServer({
    ...config,
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false },
  })
