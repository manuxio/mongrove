import { IPC } from '@shared/ipc-contract'
import type { StatsService } from '../services/stats/stats-service'
import { validateCollectionRef, validateDatabaseRef } from './explorer'
import type { IpcRegistrar } from './handler'

/** Database and collection statistics (features/database-statistics.md). */
export function registerStatsIpc(registrar: IpcRegistrar, stats: StatsService): void {
  registrar.handle(IPC.stats.database, (ref) => stats.database(ref), validateDatabaseRef)
  registrar.handle(IPC.stats.collection, (ref) => stats.collection(ref), validateCollectionRef)
}
