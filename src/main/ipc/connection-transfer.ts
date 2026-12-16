/**
 * `connectionTransfer:*` (features/connection-import-export.md): validators shared with the
 * server, and the desktop handlers. Electron-free: native dialogs and file access are
 * injected (`TransferFileAccess`), so this module is testable with fakes.
 */
import { basename } from 'node:path'
import { TRANSFER_ERROR_CODES } from '@shared/connections/transfer/common'
import { IPC } from '@shared/ipc-contract'
import {
  EXPORT_FORMATS,
  IMPORT_ACTIONS,
  IMPORT_FORMATS,
  MAX_EXPORT_CONNECTIONS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_CONNECTIONS,
  type ExportConnectionsRequest,
  type ExportFormat,
  type ImportAction,
  type ImportApplyRequest,
  type ImportFormatHint,
  type ImportOpenFileRequest,
  type ConnectionImportPreviewRequest
} from '@shared/types/connection-transfer'
import type { ConnectionTransferService } from '../services/connections/connection-transfer'
import { IpcRequestError, invalidRequest } from './errors'
import { plainObjectRequest, type IpcRegistrar } from './handler'

const FORMAT_HINTS: readonly ImportFormatHint[] = ['auto', ...IMPORT_FORMATS]
/**
 * Quick length check before the exact UTF-8 size check of the parser: a string never has
 * more UTF-16 units than its UTF-8 bytes.
 */
const MAX_TEXT_LENGTH = MAX_IMPORT_BYTES
const MAX_FILE_NAME = 255
const MAX_ID = 128

function formatHint(value: unknown): ImportFormatHint {
  if (value === undefined || value === null) return 'auto'
  if (typeof value !== 'string' || !(FORMAT_HINTS as readonly string[]).includes(value)) {
    throw invalidRequest(`format must be one of ${FORMAT_HINTS.join(', ')}`)
  }
  return value as ImportFormatHint
}

export function validateImportOpenFileRequest(raw: unknown): ImportOpenFileRequest {
  const request = raw === undefined ? {} : plainObjectRequest(raw)
  return { format: formatHint(request['format']) }
}

export function validateImportPreviewRequest(raw: unknown): ConnectionImportPreviewRequest {
  const request = plainObjectRequest(raw)
  const text = request['text']
  if (typeof text !== 'string') throw invalidRequest('text must be a string')
  if (text.length > MAX_TEXT_LENGTH) {
    throw new IpcRequestError(TRANSFER_ERROR_CODES.tooLarge, 'Import too large')
  }
  const result: ConnectionImportPreviewRequest = { text, format: formatHint(request['format']) }
  const fileName = request['fileName']
  if (fileName !== undefined && fileName !== null && fileName !== '') {
    if (typeof fileName !== 'string' || fileName.length > MAX_FILE_NAME) {
      throw invalidRequest(`fileName must be a string of at most ${MAX_FILE_NAME} characters`)
    }
    // Only a display name: never a path.
    result.fileName = basename(fileName.replace(/\\/g, '/'))
  }
  return result
}

export function validateImportApplyRequest(raw: unknown): ImportApplyRequest {
  const request = plainObjectRequest(raw)
  const previewId = request['previewId']
  if (typeof previewId !== 'string' || previewId === '' || previewId.length > MAX_ID) {
    throw invalidRequest('previewId must be a non-empty string')
  }
  const items = request['items']
  if (!Array.isArray(items) || items.length > MAX_IMPORT_CONNECTIONS) {
    throw invalidRequest(`items must be an array of at most ${MAX_IMPORT_CONNECTIONS} entries`)
  }
  const seen = new Set<number>()
  const result = (items as unknown[]).map((raw) => {
    const item = plainObjectRequest(raw)
    const index = item['index']
    const action = item['action']
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
      throw invalidRequest('items[].index must be a non-negative integer')
    }
    if (seen.has(index)) throw invalidRequest('items[].index must be unique')
    seen.add(index)
    if (typeof action !== 'string' || !(IMPORT_ACTIONS as readonly string[]).includes(action)) {
      throw invalidRequest(`items[].action must be one of ${IMPORT_ACTIONS.join(', ')}`)
    }
    return { index, action: action as ImportAction }
  })
  return { previewId, items: result }
}

export function validateExportRequest(raw: unknown): ExportConnectionsRequest {
  const request = plainObjectRequest(raw)
  const ids = request['connectionIds']
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_EXPORT_CONNECTIONS) {
    throw invalidRequest(`connectionIds must list 1 to ${MAX_EXPORT_CONNECTIONS} ids`)
  }
  const connectionIds = [
    ...new Set(
      (ids as unknown[]).map((id) => {
        if (typeof id !== 'string' || id === '' || id.length > MAX_ID) {
          throw invalidRequest('connectionIds must be non-empty strings')
        }
        return id
      })
    )
  ]
  const format = request['format']
  if (typeof format !== 'string' || !(EXPORT_FORMATS as readonly string[]).includes(format)) {
    throw invalidRequest(`format must be one of ${EXPORT_FORMATS.join(', ')}`)
  }
  const includeCredentials = request['includeCredentials'] ?? false
  if (typeof includeCredentials !== 'boolean') {
    throw invalidRequest('includeCredentials must be a boolean')
  }
  return { connectionIds, format: format as ExportFormat, includeCredentials }
}

/** Native dialogs and file access of the desktop app. */
export interface TransferFileAccess {
  /** Open dialog; the chosen path or null. */
  chooseImportFile: () => Promise<string | null>
  /** Save dialog with a suggested name; the chosen path or null. */
  chooseExportFile: (suggestedName: string, format: ExportFormat) => Promise<string | null>
  /** File size in bytes (to refuse large files before reading them). */
  size: (path: string) => Promise<number>
  readText: (path: string) => Promise<string>
  /** Writes the file readable by the user only when it holds passwords. */
  writeText: (path: string, content: string, privateFile: boolean) => Promise<void>
}

export interface ConnectionTransferIpcDeps {
  service: ConnectionTransferService
  files: TransferFileAccess
}

/** Desktop handlers. Server mode registers its own (`register-server-ipc.ts`). */
export function registerConnectionTransferIpc(
  registrar: IpcRegistrar,
  { service, files }: ConnectionTransferIpcDeps
): void {
  registrar.handle(
    IPC.connectionTransfer.openImportFile,
    async ({ format }) => {
      const path = await files.chooseImportFile()
      if (path === null) return null
      let text: string
      try {
        if ((await files.size(path)) > MAX_IMPORT_BYTES) {
          throw new IpcRequestError(TRANSFER_ERROR_CODES.tooLarge, 'Import too large')
        }
        text = await files.readText(path)
      } catch (error) {
        if (error instanceof IpcRequestError) throw error
        throw new IpcRequestError(TRANSFER_ERROR_CODES.unreadableFile, 'File not readable')
      }
      return service.preview(text, { fileName: basename(path), format: format ?? 'auto' })
    },
    validateImportOpenFileRequest
  )
  registrar.handle(
    IPC.connectionTransfer.preview,
    ({ text, fileName, format }) =>
      service.preview(text, {
        format: format ?? 'auto',
        ...(fileName !== undefined ? { fileName } : {})
      }),
    validateImportPreviewRequest
  )
  registrar.handle(
    IPC.connectionTransfer.apply,
    (request) => service.apply(request),
    validateImportApplyRequest
  )
  registrar.handle(
    IPC.connectionTransfer.export,
    async (request) => {
      const exported = service.exportContent(request, true)
      const path = await files.chooseExportFile(exported.fileName, request.format)
      if (path === null) return { status: 'cancelled' as const }
      try {
        await files.writeText(path, exported.content, request.includeCredentials)
      } catch {
        throw new IpcRequestError(TRANSFER_ERROR_CODES.unwritableFile, 'File not writable')
      }
      return { status: 'saved' as const, count: exported.count, fileName: basename(path) }
    },
    validateExportRequest
  )
}
