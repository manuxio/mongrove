/**
 * MongoDB names used by the Users and roles tab (features/users-and-roles.md): built-in roles
 * and privilege actions. Not translated (MongoDB names). The server stays the authority: a
 * role or action it does not know is refused with its own message.
 */

/** Built-in roles that exist in every database. */
export const DATABASE_BUILTIN_ROLES = [
  'read',
  'readWrite',
  'dbAdmin',
  'dbOwner',
  'userAdmin'
] as const

/** Built-in roles that exist only in the admin database. */
export const ADMIN_BUILTIN_ROLES = [
  'readAnyDatabase',
  'readWriteAnyDatabase',
  'userAdminAnyDatabase',
  'dbAdminAnyDatabase',
  'clusterAdmin',
  'clusterManager',
  'clusterMonitor',
  'hostManager',
  'backup',
  'restore',
  'root',
  'directShardOperations',
  'enableSharding',
  'searchCoordinator'
] as const

/** The built-in roles that can be granted in `database`. */
export function builtinRolesOf(database: string): string[] {
  return database === 'admin'
    ? [...DATABASE_BUILTIN_ROLES, ...ADMIN_BUILTIN_ROLES]
    : [...DATABASE_BUILTIN_ROLES]
}

/** Whether `role @ database` is a built-in role. */
export function isBuiltinRole(role: string, database: string): boolean {
  return builtinRolesOf(database).includes(role)
}

/** Actions of database / collection resources, grouped as in the MongoDB manual. */
export const DATABASE_ACTIONS = [
  // Query and write
  'find',
  'insert',
  'remove',
  'update',
  'bypassDocumentValidation',
  'useUUID',
  // Database management
  'changeCustomData',
  'changeOwnCustomData',
  'changeOwnPassword',
  'changePassword',
  'changeStream',
  'collMod',
  'compact',
  'convertToCapped',
  'createCollection',
  'createIndex',
  'createRole',
  'createUser',
  'dropCollection',
  'dropIndex',
  'dropRole',
  'dropUser',
  'enableProfiler',
  'grantRole',
  'killCursors',
  'killAnyCursor',
  'planCacheIndexFilter',
  'planCacheRead',
  'planCacheWrite',
  'reIndex',
  'renameCollectionSameDB',
  'revokeRole',
  'setAuthenticationRestriction',
  'unlock',
  'viewRole',
  'viewUser',
  // Diagnostics
  'collStats',
  'dbHash',
  'dbStats',
  'indexStats',
  'listCollections',
  'listIndexes',
  'listSearchIndexes',
  'validate',
  'analyzeShardKey',
  'createSearchIndexes',
  'dropSearchIndex',
  'updateSearchIndex'
] as const

/** Actions of the cluster resource. */
export const CLUSTER_ACTIONS = [
  'addShard',
  'appendOplogNote',
  'applicationMessage',
  'authSchemaUpgrade',
  'checkFreeMonitoringStatus',
  'cleanupOrphaned',
  'connPoolStats',
  'connPoolSync',
  'cpuProfiler',
  'dropConnections',
  'enableSharding',
  'flushRouterConfig',
  'fsync',
  'getClusterParameter',
  'getCmdLineOpts',
  'getDefaultRWConcern',
  'getLog',
  'getParameter',
  'getShardMap',
  'hostInfo',
  'inprog',
  'invalidateUserCache',
  'killAnySession',
  'killop',
  'listDatabases',
  'listSessions',
  'listShards',
  'logRotate',
  'netstat',
  'replSetConfigure',
  'replSetGetConfig',
  'replSetGetStatus',
  'replSetHeartbeat',
  'replSetStateChange',
  'resync',
  'serverStatus',
  'setClusterParameter',
  'setDefaultRWConcern',
  'setFeatureCompatibilityVersion',
  'setParameter',
  'shutdown',
  'top',
  'useTenant'
] as const

/** Every action offered by the privilege editor, sorted, without duplicates. */
export const PRIVILEGE_ACTIONS: readonly string[] = [
  ...new Set<string>([...DATABASE_ACTIONS, ...CLUSTER_ACTIONS])
].sort((a, b) => a.localeCompare(b))
