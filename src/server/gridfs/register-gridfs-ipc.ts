/**
 * GridFS channels in server mode (features/gridfs.md). `ServerRegistrar` enforces the
 * channel policies first (read access for listing, previews and links; write access for
 * upload links, delete and rename); these handlers bind links to the caller's session.
 */
import { IPC } from '@shared/ipc-contract'
import { normalizeContentType, contentTypeFromFilename } from '@shared/gridfs/content-type'
import { GRIDFS_ERROR_CODES } from '@shared/types/gridfs'
import { IpcRequestError } from '../../main/ipc/errors'
import {
  registerGridFsCommonIpc,
  validateGridFsDownloadRequest,
  validateGridFsLinkRequest,
  validateGridFsTransferRequest,
  validateGridFsUploadLinkRequest,
  validateGridFsUploadRequest
} from '../../main/ipc/gridfs'
import type { InvokeEventLike } from '../../main/ipc/handler'
import type { GridFsLinks } from '../../main/services/gridfs/gridfs-links'
import { GridFsService, decodeFileId } from '../../main/services/gridfs/gridfs-service'
import type { ConnectionServices } from '../../main/services/connections'
import type { SharedConnections } from '../connections/shared-connections'
import { requireUser, type ServerRegistrar } from '../ipc/server-registrar'
import type { UserDataRegistry } from '../users/user-data'

/** Path of the GridFS HTTP route (`gridfs-routes.ts`); links are this plus a token. */
export const GRIDFS_ROUTE_PREFIX = '/api/gridfs/'

export interface ServerGridFsDeps {
  connections: ConnectionServices
  shared: SharedConnections
  users: UserDataRegistry
  links: GridFsLinks
  /** Largest accepted upload, in bytes. */
  maxUploadBytes: number
}

/** The GridFS service of the caller (their connections, their query timeout). */
export function gridFsServiceFor(
  deps: Pick<ServerGridFsDeps, 'connections' | 'shared' | 'users'>,
  sub: string
): Promise<GridFsService> {
  return deps.users.get(sub).then(
    (data) =>
      new GridFsService(deps.shared.providerFor(sub), {
        defaultMaxTimeMS: () => data.settings.get().query.defaultTimeoutMs,
        typedConfirmationRequired: (connectionId) =>
          deps.connections.store.require(connectionId).appearance.typedConfirmation
      })
  )
}

function notAvailable(): never {
  throw new IpcRequestError(GRIDFS_ERROR_CODES.notAvailable, 'Not available in server mode')
}

export function registerServerGridFsIpc(registrar: ServerRegistrar, deps: ServerGridFsDeps): void {
  const serviceFor = (event: InvokeEventLike): Promise<GridFsService> =>
    gridFsServiceFor(deps, requireUser(event).user.sub)

  registerGridFsCommonIpc(registrar, serviceFor)

  registrar.handle(
    IPC.gridfs.createLink,
    async (request, event) => {
      const context = requireUser(event)
      const fileId = decodeFileId(request.fileId)
      // The file must exist and the user must have the connection open.
      await (await serviceFor(event)).requireFile(request, fileId)
      const token = deps.links.create({
        kind: request.purpose,
        connectionId: request.connectionId,
        database: request.database,
        bucket: request.bucket,
        fileId,
        owner: context.user.sub,
        sessionId: context.sessionId
      })
      return { url: `${GRIDFS_ROUTE_PREFIX}${token}` }
    },
    validateGridFsLinkRequest
  )

  registrar.handle(
    IPC.gridfs.createUploadLink,
    (request, event) => {
      const context = requireUser(event)
      if (request.size > deps.maxUploadBytes) {
        throw new IpcRequestError(GRIDFS_ERROR_CODES.tooLarge, 'The file is too large')
      }
      // Fails with errors:connection.notConnected when the user has not opened it.
      deps.shared.providerFor(context.user.sub).getClient(request.connectionId)
      const token = deps.links.create({
        kind: 'upload',
        connectionId: request.connectionId,
        database: request.database,
        bucket: request.bucket,
        fileId: null,
        owner: context.user.sub,
        sessionId: context.sessionId,
        upload: {
          filename: request.filename,
          contentType:
            normalizeContentType(request.contentType) ?? contentTypeFromFilename(request.filename)
        }
      })
      return { url: `${GRIDFS_ROUTE_PREFIX}${token}`, maxBytes: deps.maxUploadBytes }
    },
    validateGridFsUploadLinkRequest
  )

  // Desktop only: the browser downloads and uploads through links (denied by policy too).
  registrar.handle(IPC.gridfs.download, () => notAvailable(), validateGridFsDownloadRequest)
  registrar.handle(IPC.gridfs.upload, () => notAvailable(), validateGridFsUploadRequest)
  registrar.handle(IPC.gridfs.cancelTransfer, () => notAvailable(), validateGridFsTransferRequest)
}
