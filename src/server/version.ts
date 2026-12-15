/** Injected by the server build (vite.server.config.ts); "dev" when running from sources. */
declare const __MONGROVE_VERSION__: string | undefined

export const SERVER_VERSION: string =
  typeof __MONGROVE_VERSION__ === 'string' ? __MONGROVE_VERSION__ : 'dev'
