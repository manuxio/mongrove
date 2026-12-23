/**
 * Node flags of the SmartShell worker in server mode (features/smartshell.md, "Safety").
 *
 * Code generation from strings is disabled (`eval` / `new Function` in the worker's own
 * realm), so user code cannot reach `process` through
 * `db.constructor.constructor("return process")()`; the shell's own code still runs through
 * `node:vm`, which the switch does not affect. As a second line, Node's permission model
 * limits what code that gets out anyway can do: it may read only the app's own code (the built server and node_modules), so
 * the data folder (secrets, users, settings) and the rest of the disk are out of reach; it
 * may not write files, start processes or worker threads, or load native addons. The network
 * must stay reachable (the worker connects to MongoDB): Node 24 does not restrict it, newer
 * versions deny it unless `--allow-net` is given, a flag Node 24 refuses as unknown.
 *
 * Optional native dependencies of the driver (kerberos, os-dns-native, client-side
 * encryption…) fail to load and are skipped; system CA stores are not read, so TLS trusts
 * Node's bundled root certificates plus the CA given in the connection.
 */
import { existsSync } from 'node:fs'
import { dirname, join, posix, resolve, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SHELL_WORKER_HEAP_MB = 512

/**
 * The app root: the nearest folder above this file that holds a package.json (`/app` when
 * built into `/app/out/server`), or two levels up when none is found.
 */
export function defaultAppDir(from: string = dirname(fileURLToPath(import.meta.url))): string {
  let dir = from
  for (;;) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return resolve(from, '..', '..')
    dir = parent
  }
}

/**
 * Windows: the permission checks compare paths case-sensitively, and the drive letter of the
 * worker's module paths follows the script path it was started with (`c:` or `C:`).
 */
function driveVariants(path: string, platform: NodeJS.Platform): string[] {
  const match = /^([a-zA-Z]):/.exec(path)
  if (platform !== 'win32' || !match) return [path]
  const rest = path.slice(1)
  return [match[1]!.toUpperCase() + rest, match[1]!.toLowerCase() + rest]
}

/** Whether this Node version's permission model covers the network. */
export function nodeRestrictsNetwork(): boolean {
  return process.allowedNodeEnvironmentFlags.has('--allow-net')
}

export function shellWorkerExecArgv(
  appDir: string = defaultAppDir(),
  platform: NodeJS.Platform = process.platform,
  restrictsNetwork: boolean = nodeRestrictsNetwork()
): string[] {
  const path = platform === 'win32' ? win32 : posix
  const root = path.resolve(appDir)
  // A folder grants read access to everything below it.
  const readable = [path.join(root, 'out', 'server'), path.join(root, 'node_modules')]
  return [
    `--max-old-space-size=${SHELL_WORKER_HEAP_MB}`,
    '--disallow-code-generation-from-strings',
    '--permission',
    // The flag is experimental: without the second one, every shell logs a warning.
    ...(restrictsNetwork ? ['--allow-net', '--disable-warning=ExperimentalWarning'] : []),
    ...readable
      .flatMap((dir) => driveVariants(dir, platform))
      .map((dir) => `--allow-fs-read=${dir}`)
  ]
}
