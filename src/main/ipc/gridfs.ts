/**
 * GridFS IPC (features/gridfs.md): request validators, the handlers shared by both runtimes
 * and the desktop-only ones (native dialogs, transfers with progress, media links).
 * Electron-free: dialogs and event delivery are injected.
 */
import type { EjsonPayload } from '@shared/bson-serialize'
import { IPC } from '@shared/ipc-contract'
import {
  GRIDFS_ERROR_CODES,
  GRIDFS_FILENAME_MODES,
  GRIDFS_MAX_FILENAME_LENGTH,
  GRIDFS_MAX_FILES_PER_REQUEST,
  GRIDFS_MAX_UPLOAD_FILES,
  GRIDFS_SORT_FIELDS,
  type BucketRef,
  type GridFsCountRequest,
  type GridFsDeleteRequest,
  type GridFsDownloadRequest,
  type GridFsFileRequest,
  type GridFsFilenameMode,
  type GridFsFilter,
  type GridFsLinkRequest,
  type GridFsListRequest,
  type GridFsRenameRequest,
  type GridFsSortField,
  type GridFsTransferProgress,
  type GridFsTransferRequest,
  type GridFsUploadLinkRequest,
  type GridFsUploadRequest
} from '@shared/types/gridfs'
import { PAGE_SIZES } from '@shared/types/settings'
import {
  decodeFileId,
  type GridFsService,
  type StoredFile
} from '../services/gridfs/gridfs-service'
import type { GridFsLinks } from '../services/gridfs/gridfs-links'
import { safeFileName } from '../services/gridfs/media-http'
import {
  TransferRegistry,
  downloadToPaths,
  uniquePath,
  uploadFromPaths
} from '../services/gridfs/transfers'
import { IpcRequestError, invalidRequest } from './errors'
import { requireName } from './explorer'
import { plainObjectRequest, type InvokeEventLike, type IpcRegistrar } from './handler'

/** Longest filename search or metadata query accepted. */
const MAX_FILTER_TEXT = 64 * 1024
const MAX_TRANSFER_ID = 128
const MAX_UPLOAD_SIZE = Number.MAX_SAFE_INTEGER
/** Largest page of the file list (the largest page size of Settings). */
const MAX_PAGE_SIZE = Math.max(...PAGE_SIZES)

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** A canonical EJSON value: any JSON value (objects must be plain). Decoded by the service. */
function ejsonValue(value: unknown, field: string): EjsonPayload {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    throw invalidRequest(`${field} must be a canonical EJSON value`)
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !isPlainObject(value)
  ) {
    throw invalidRequest(`${field} must be a canonical EJSON value`)
  }
  return value as EjsonPayload
}

function text(request: Record<string, unknown>, field: string, max: number): string {
  const value = request[field]
  if (typeof value !== 'string' || value.length > max) {
    throw invalidRequest(`${field} must be a string of at most ${max} characters`)
  }
  return value
}

function integer(
  request: Record<string, unknown>,
  field: string,
  min: number,
  max: number
): number {
  const value = request[field]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw invalidRequest(`${field} must be an integer from ${min} to ${max}`)
  }
  return value
}

export function validateBucketRef(raw: unknown): BucketRef {
  const request = plainObjectRequest(raw)
  return {
    connectionId: requireName(request, 'connectionId'),
    database: requireName(request, 'database'),
    bucket: requireName(request, 'bucket')
  }
}

function validateFilter(raw: unknown): GridFsFilter {
  if (!isPlainObject(raw)) throw invalidRequest('filter must be an object')
  const mode = raw['filenameMode']
  if (!(GRIDFS_FILENAME_MODES as readonly unknown[]).includes(mode)) {
    throw invalidRequest(`filenameMode must be one of ${GRIDFS_FILENAME_MODES.join(', ')}`)
  }
  const days = raw['uploadedWithinDays']
  if (
    days !== null &&
    (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 36_500)
  ) {
    throw invalidRequest('uploadedWithinDays must be null or an integer from 1 to 36500')
  }
  return {
    filename: text(raw, 'filename', MAX_FILTER_TEXT),
    filenameMode: mode as GridFsFilenameMode,
    query: text(raw, 'query', MAX_FILTER_TEXT),
    uploadedWithinDays: days
  }
}

export function validateGridFsListRequest(raw: unknown): GridFsListRequest {
  const request = plainObjectRequest(raw)
  const sort = request['sort']
  if (
    !isPlainObject(sort) ||
    !(GRIDFS_SORT_FIELDS as readonly unknown[]).includes(sort['field']) ||
    (sort['direction'] !== 1 && sort['direction'] !== -1)
  ) {
    throw invalidRequest(
      `sort must be { field: ${GRIDFS_SORT_FIELDS.join(' | ')}, direction: 1 | -1 }`
    )
  }
  return {
    ...validateBucketRef(request),
    filter: validateFilter(request['filter']),
    sort: { field: sort['field'] as GridFsSortField, direction: sort['direction'] },
    page: integer(request, 'page', 0, 1_000_000_000),
    pageSize: integer(request, 'pageSize', 1, MAX_PAGE_SIZE)
  }
}

export function validateGridFsCountRequest(raw: unknown): GridFsCountRequest {
  const request = plainObjectRequest(raw)
  return { ...validateBucketRef(request), filter: validateFilter(request['filter']) }
}

export function validateGridFsFileRequest(raw: unknown): GridFsFileRequest {
  const request = plainObjectRequest(raw)
  return { ...validateBucketRef(request), fileId: ejsonValue(request['fileId'], 'fileId') }
}

export function validateGridFsLinkRequest(raw: unknown): GridFsLinkRequest {
  const request = plainObjectRequest(raw)
  const purpose = request['purpose']
  if (purpose !== 'media' && purpose !== 'download') {
    throw invalidRequest('purpose must be "media" or "download"')
  }
  return { ...validateGridFsFileRequest(request), purpose }
}

function fileIds(request: Record<string, unknown>): EjsonPayload[] {
  const ids = request['fileIds']
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > GRIDFS_MAX_FILES_PER_REQUEST) {
    throw invalidRequest(`fileIds must be an array of 1 to ${GRIDFS_MAX_FILES_PER_REQUEST} ids`)
  }
  return (ids as unknown[]).map((id, i) => ejsonValue(id, `fileIds[${i}]`))
}

export function validateGridFsDeleteRequest(raw: unknown): GridFsDeleteRequest {
  const request = plainObjectRequest(raw)
  const confirmName = request['confirmName']
  if (confirmName !== undefined && (typeof confirmName !== 'string' || confirmName.length > 1024)) {
    throw invalidRequest('confirmName must be a string of at most 1024 characters')
  }
  return {
    ...validateBucketRef(request),
    fileIds: fileIds(request),
    ...(confirmName === undefined ? {} : { confirmName })
  }
}

export function validateGridFsRenameRequest(raw: unknown): GridFsRenameRequest {
  const request = plainObjectRequest(raw)
  return {
    ...validateGridFsFileRequest(request),
    filename: requireName(request, 'filename', GRIDFS_MAX_FILENAME_LENGTH)
  }
}

function transferId(request: Record<string, unknown>): string {
  return requireName(request, 'transferId', MAX_TRANSFER_ID)
}

export function validateGridFsDownloadRequest(raw: unknown): GridFsDownloadRequest {
  const request = plainObjectRequest(raw)
  return {
    ...validateBucketRef(request),
    transferId: transferId(request),
    fileIds: fileIds(request)
  }
}

export function validateGridFsUploadRequest(raw: unknown): GridFsUploadRequest {
  const request = plainObjectRequest(raw)
  return { ...validateBucketRef(request), transferId: transferId(request) }
}

export function validateGridFsTransferRequest(raw: unknown): GridFsTransferRequest {
  return { transferId: transferId(plainObjectRequest(raw)) }
}

export function validateGridFsUploadLinkRequest(raw: unknown): GridFsUploadLinkRequest {
  const request = plainObjectRequest(raw)
  return {
    ...validateBucketRef(request),
    filename: requireName(request, 'filename', GRIDFS_MAX_FILENAME_LENGTH),
    contentType: text(request, 'contentType', 255),
    size: integer(request, 'size', 0, MAX_UPLOAD_SIZE)
  }
}

/** The service for a request (one per user in server mode). */
export type GridFsServiceFor = (event: InvokeEventLike) => GridFsService | Promise<GridFsService>

/** Handlers shared by the desktop app and server mode: list, count, stats, preview, delete, rename. */
export function registerGridFsCommonIpc(
  registrar: IpcRegistrar,
  serviceFor: GridFsServiceFor
): void {
  registrar.handle(
    IPC.gridfs.list,
    async (request, event) => (await serviceFor(event)).list(request),
    validateGridFsListRequest
  )
  registrar.handle(
    IPC.gridfs.count,
    async (request, event) => (await serviceFor(event)).count(request),
    validateGridFsCountRequest
  )
  registrar.handle(
    IPC.gridfs.stats,
    async (ref, event) => (await serviceFor(event)).stats(ref),
    validateBucketRef
  )
  registrar.handle(
    IPC.gridfs.previewText,
    async (request, event) => (await serviceFor(event)).previewText(request),
    validateGridFsFileRequest
  )
  registrar.handle(
    IPC.gridfs.delete,
    async (request, event) => (await serviceFor(event)).delete(request),
    validateGridFsDeleteRequest
  )
  registrar.handle(
    IPC.gridfs.rename,
    async (request, event) => (await serviceFor(event)).rename(request),
    validateGridFsRenameRequest
  )
}

/** Native dialogs of the desktop download / upload (Electron in the app, fakes in tests). */
export interface GridFsDialogs {
  /** Save dialog for one file; the chosen path or null. */
  saveFile(defaultName: string): Promise<string | null>
  /** Folder picker for several files; the chosen folder or null. */
  chooseFolder(): Promise<string | null>
  /** Open dialog (several files); the chosen paths (empty when dismissed). */
  openFiles(): Promise<string[]>
}

export interface GridFsDesktopDeps {
  service: GridFsService
  links: GridFsLinks
  dialogs: GridFsDialogs
  transfers: TransferRegistry
  /** URL of a media link token (`mongrove-media://file/<token>`). */
  mediaUrl: (token: string) => string
  /** Sends a progress event to the window that sent the request. */
  emit: (senderId: number | undefined, progress: GridFsTransferProgress) => void
}

function notAvailable(): never {
  throw new IpcRequestError(GRIDFS_ERROR_CODES.notAvailable, 'Not available in this mode')
}

/** The desktop-only handlers: media links, downloads and uploads through native dialogs. */
export function registerGridFsDesktopIpc(registrar: IpcRegistrar, deps: GridFsDesktopDeps): void {
  const { service, links, transfers } = deps
  registerGridFsCommonIpc(registrar, () => service)

  registrar.handle(
    IPC.gridfs.createLink,
    async (request) => {
      // The desktop app saves files through main (`gridfs:download`), never through links.
      if (request.purpose !== 'media') notAvailable()
      const fileId = decodeFileId(request.fileId)
      await service.requireFile(request, fileId)
      const token = links.create({
        kind: 'media',
        connectionId: request.connectionId,
        database: request.database,
        bucket: request.bucket,
        fileId,
        owner: 'desktop'
      })
      return { url: deps.mediaUrl(token) }
    },
    validateGridFsLinkRequest
  )

  registrar.handle(
    IPC.gridfs.download,
    async (request, event) => {
      const owner = event.sender?.id
      const files: StoredFile[] = []
      for (const id of request.fileIds) {
        files.push(await service.requireFile(request, decodeFileId(id)))
      }
      let items: { file: StoredFile; path: string }[]
      if (files.length === 1) {
        const [file] = files as [StoredFile]
        const path = await deps.dialogs.saveFile(safeFileName(file.filename))
        if (path === null) return { status: 'dismissed', files: 0, bytes: 0 }
        items = [{ file, path }]
      } else {
        const folder = await deps.dialogs.chooseFolder()
        if (folder === null) return { status: 'dismissed', files: 0, bytes: 0 }
        const taken = new Set<string>()
        items = []
        for (const file of files) {
          items.push({ file, path: await uniquePath(folder, file.filename, taken) })
        }
      }
      const controller = transfers.start(owner, request.transferId)
      try {
        return await downloadToPaths(service, request, items, {
          signal: controller.signal,
          onProgress: (progress) =>
            deps.emit(owner, { transferId: request.transferId, ...progress })
        })
      } finally {
        transfers.finish(owner, request.transferId)
      }
    },
    validateGridFsDownloadRequest
  )

  registrar.handle(
    IPC.gridfs.upload,
    async (request, event) => {
      const owner = event.sender?.id
      const paths = await deps.dialogs.openFiles()
      if (paths.length === 0) return { status: 'dismissed', files: 0, bytes: 0 }
      if (paths.length > GRIDFS_MAX_UPLOAD_FILES) {
        throw invalidRequest(`At most ${GRIDFS_MAX_UPLOAD_FILES} files can be uploaded at once`)
      }
      const controller = transfers.start(owner, request.transferId)
      try {
        return await uploadFromPaths(service, request, paths, {
          signal: controller.signal,
          onProgress: (progress) =>
            deps.emit(owner, { transferId: request.transferId, ...progress })
        })
      } finally {
        transfers.finish(owner, request.transferId)
      }
    },
    validateGridFsUploadRequest
  )

  registrar.handle(
    IPC.gridfs.cancelTransfer,
    ({ transferId: id }, event) => transfers.cancel(event.sender?.id, id),
    validateGridFsTransferRequest
  )

  // Server mode only.
  registrar.handle(
    IPC.gridfs.createUploadLink,
    () => notAvailable(),
    validateGridFsUploadLinkRequest
  )
}
