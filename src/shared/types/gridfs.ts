/**
 * GridFS buckets (features/gridfs.md). File ids and file documents are canonical EJSON
 * payloads (`toIpc` / `fromIpc`), never plain JS values: an id may be any BSON type.
 */
import type { EjsonPayload } from '../bson-serialize'

/** Addresses a GridFS bucket (`<bucket>.files` + `<bucket>.chunks`) of a live connection. */
export interface BucketRef {
  connectionId: string
  database: string
  bucket: string
}

export const GRIDFS_SORT_FIELDS = ['filename', 'length', 'uploadDate', 'contentType'] as const
export type GridFsSortField = (typeof GRIDFS_SORT_FIELDS)[number]

export interface GridFsSort {
  field: GridFsSortField
  direction: 1 | -1
}

export const GRIDFS_FILENAME_MODES = ['contains', 'regex'] as const
export type GridFsFilenameMode = (typeof GRIDFS_FILENAME_MODES)[number]

/** "Uploaded" choices of the toolbar, in days (null = any time). */
export const GRIDFS_UPLOADED_WITHIN_DAYS = [1, 7, 30, 365] as const

/** The search of a GridFS tab. Empty texts mean "no condition". */
export interface GridFsFilter {
  /** Filename search text. */
  filename: string
  filenameMode: GridFsFilenameMode
  /** Condition on the file documents, in shell syntax (like the Query field). */
  query: string
  /** Only files uploaded in the last N days; null for any time. */
  uploadedWithinDays: number | null
}

export interface GridFsListRequest extends BucketRef {
  filter: GridFsFilter
  sort: GridFsSort
  /** 0-based page. */
  page: number
  pageSize: number
}

export interface GridFsListResponse {
  /** Array of file documents of `<bucket>.files`, canonical EJSON. */
  files: EjsonPayload
  /** 0-based index of the first file of the page. */
  firstIndex: number
  hasMore: boolean
}

export interface GridFsCountRequest extends BucketRef {
  filter: GridFsFilter
}

export interface GridFsCountResponse {
  count: number
}

/** Number of files and their total size, or null when unknown (timeout, privileges). */
export interface GridFsStats {
  files: number
  totalBytes: number
}

/** Addresses one file of a bucket. */
export interface GridFsFileRequest extends BucketRef {
  /** The file's `_id`, canonical EJSON. */
  fileId: EjsonPayload
}

/** Bytes read for a text preview (never the whole file). */
export const GRIDFS_TEXT_PREVIEW_BYTES = 256 * 1024

export interface GridFsTextPreview {
  /** UTF-8 decoded text of the first bytes ('' for binary files). */
  text: string
  /** The file is longer than what was read. */
  truncated: boolean
  /** NUL bytes found: not a text file. */
  binary: boolean
}

export type GridFsLinkPurpose = 'media' | 'download'

export interface GridFsLinkRequest extends GridFsFileRequest {
  /**
   * `media`: inline, for `<img>` / `<audio>` / `<video>` (both runtimes). `download`: an
   * attachment the browser saves (server mode only; the desktop app saves through main).
   */
  purpose: GridFsLinkPurpose
}

export interface GridFsLinkResponse {
  /** `mongrove-media://file/<token>` (desktop) or `/api/gridfs/<token>` (server mode). */
  url: string
}

/** Most files in one delete or download request. */
export const GRIDFS_MAX_FILES_PER_REQUEST = 1000

export interface GridFsDeleteRequest extends BucketRef {
  /** `_id`s, each canonical EJSON. */
  fileIds: EjsonPayload[]
  /** The bucket name, on connections with typed confirmation. */
  confirmName?: string
}

export interface GridFsDeleteResponse {
  deleted: number
  /** Ids that no longer existed. */
  missing: number
}

export const GRIDFS_MAX_FILENAME_LENGTH = 1024

export interface GridFsRenameRequest extends GridFsFileRequest {
  filename: string
}

/** Desktop only: save files to disk through native dialogs, with progress events. */
export interface GridFsDownloadRequest extends BucketRef {
  /** Chosen by the renderer; progress events and cancel use it. */
  transferId: string
  fileIds: EjsonPayload[]
}

/** Desktop only: pick files with a native dialog and upload them. */
export interface GridFsUploadRequest extends BucketRef {
  transferId: string
}

/** Most files picked in one upload dialog. */
export const GRIDFS_MAX_UPLOAD_FILES = 100

export interface GridFsTransferResult {
  /** `dismissed`: the dialog was closed without choosing. */
  status: 'done' | 'cancelled' | 'dismissed'
  /** Files completely transferred. */
  files: number
  bytes: number
}

export interface GridFsTransferRequest {
  transferId: string
}

/** Progress of a desktop transfer (event `gridfs:transfer`, only to the window that asked). */
export interface GridFsTransferProgress {
  transferId: string
  /** 0-based index of the current file. */
  fileIndex: number
  fileCount: number
  filename: string
  /** Bytes of the current file transferred so far. */
  bytes: number
  /** Size of the current file. */
  totalBytes: number
}

/** Server mode only: a one-time URL to POST one file's bytes to. */
export interface GridFsUploadLinkRequest extends BucketRef {
  filename: string
  /** The browser's type of the file; '' when unknown. */
  contentType: string
  /** Size announced by the browser (checked against the limit before sending). */
  size: number
}

export interface GridFsUploadLinkResponse {
  url: string
  /** Largest accepted upload, in bytes. */
  maxBytes: number
}

/** Body of a successful upload POST (server mode). */
export interface GridFsUploadResult {
  /** The new file's `_id`, canonical EJSON. */
  id: EjsonPayload
  bytes: number
}

/** i18n error codes (namespace `errors`). */
export const GRIDFS_ERROR_CODES = {
  /** The file does not exist (deleted meanwhile). */
  fileNotFound: 'errors:gridfs.fileNotFound',
  /** The bucket name must be typed to confirm (typed-confirmation connections). */
  confirmationRequired: 'errors:gridfs.confirmationRequired',
  /** The upload is larger than the server allows. */
  tooLarge: 'errors:gridfs.tooLarge',
  /** A file name is needed. */
  filenameRequired: 'errors:gridfs.filenameRequired',
  /** Not available in this mode (desktop-only or server-only channel). */
  notAvailable: 'errors:gridfs.notAvailable',
  /** The upload failed (network or server). */
  uploadFailed: 'errors:gridfs.uploadFailed',
  /** The transfer is already over (cancel of a finished transfer). */
  transferNotFound: 'errors:gridfs.transferNotFound'
} as const
