import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  UPLOAD_REF_PREFIX,
  type UploadFileRequest,
  type UploadFileResponse,
  type UploadKind
} from '@shared/types/auth'
import { invalidRequest } from '../../main/ipc/errors'
import { plainObjectRequest } from '../../main/ipc/handler'
import type { BinaryEncryptor } from '../secrets/aes-gcm-encryptor'

/** Largest uploaded file, decoded. */
export const MAX_UPLOAD_BYTES = 1024 * 1024
export const MAX_UPLOAD_NAME_LENGTH = 255
export const UPLOADS_DIR = 'uploads'
const UPLOAD_KINDS: readonly UploadKind[] = ['pem', 'sshKey']
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Base64 of MAX_UPLOAD_BYTES, plus room for line breaks some encoders add. */
const MAX_BASE64_LENGTH = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 4096

export function validateUploadRequest(raw: unknown): UploadFileRequest {
  const request = plainObjectRequest(raw)
  const { kind, name, contentBase64 } = request
  if (typeof kind !== 'string' || !(UPLOAD_KINDS as readonly string[]).includes(kind)) {
    throw invalidRequest(`kind must be one of ${UPLOAD_KINDS.join(', ')}`)
  }
  if (typeof name !== 'string' || name.length === 0 || name.length > MAX_UPLOAD_NAME_LENGTH) {
    throw invalidRequest(`name must be a non-empty string of at most ${MAX_UPLOAD_NAME_LENGTH}`)
  }
  if (typeof contentBase64 !== 'string' || contentBase64.length > MAX_BASE64_LENGTH) {
    throw invalidRequest(`contentBase64 must be base64 of at most ${MAX_UPLOAD_BYTES} bytes`)
  }
  const compact = contentBase64.replace(/\s+/g, '')
  if (compact === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw invalidRequest('contentBase64 must be non-empty base64')
  }
  return { kind: kind as UploadKind, name, contentBase64: compact }
}

/** The upload id of an `upload:<id>` ref, or null if `value` is not a valid ref. */
export function uploadIdOf(value: string): string | null {
  if (!value.startsWith(UPLOAD_REF_PREFIX)) return null
  const id = value.slice(UPLOAD_REF_PREFIX.length)
  return ID_PATTERN.test(id) ? id : null
}

/** A file error with an fs-like code, so connection errors map it to "file unreadable". */
function fileError(message: string): Error {
  return Object.assign(new Error(message), { code: 'ENOENT' })
}

/**
 * Where the encrypted upload payloads are kept: files in `<dataDir>/uploads`
 * (`FileUploadBlobs`), or the shared state database (several replicas).
 */
export interface UploadBlobs {
  put(id: string, payload: Buffer): Promise<void>
  /** The payload, or null if there is none. */
  get(id: string): Promise<Buffer | null>
  remove(id: string): Promise<void>
}

export class FileUploadBlobs implements UploadBlobs {
  private readonly dir: string

  constructor(dataDir: string) {
    this.dir = join(dataDir, UPLOADS_DIR)
  }

  async put(id: string, payload: Buffer): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    const path = join(this.dir, id)
    const temp = `${path}.${process.pid}.tmp`
    await writeFile(temp, payload, { mode: 0o600 })
    await rename(temp, path)
  }

  async get(id: string): Promise<Buffer | null> {
    try {
      return await readFile(join(this.dir, id))
    } catch {
      return null
    }
  }

  async remove(id: string): Promise<void> {
    await rm(join(this.dir, id), { force: true })
  }
}

/**
 * TLS certificates and SSH keys uploaded by admins (they replace local paths in server mode).
 * Each file is stored encrypted (AES-256-GCM) in `<dataDir>/uploads/<id>` (or the shared
 * state database), with its kind and name inside the encrypted payload. Content is never
 * logged.
 */
export class UploadStore {
  private readonly blobs: UploadBlobs

  constructor(
    dataDir: string,
    private readonly encryptor: BinaryEncryptor,
    blobs?: UploadBlobs
  ) {
    this.blobs = blobs ?? new FileUploadBlobs(dataDir)
  }

  async save(request: UploadFileRequest): Promise<UploadFileResponse> {
    const content = Buffer.from(request.contentBase64, 'base64')
    if (content.length === 0) throw invalidRequest('The file is empty')
    if (content.length > MAX_UPLOAD_BYTES) {
      throw invalidRequest(`The file is larger than ${MAX_UPLOAD_BYTES} bytes`)
    }
    const id = randomUUID()
    const header = Buffer.from(
      JSON.stringify({ kind: request.kind, name: request.name, size: content.length }),
      'utf8'
    )
    // [4-byte header length][header JSON][content], all encrypted together.
    const length = Buffer.alloc(4)
    length.writeUInt32BE(header.length)
    const payload = this.encryptor.encryptBytes(Buffer.concat([length, header, content]))
    await this.blobs.put(id, payload)
    return { ref: `${UPLOAD_REF_PREFIX}${id}` }
  }

  async exists(ref: string): Promise<boolean> {
    try {
      await this.read(ref)
      return true
    } catch {
      return false
    }
  }

  /** The decrypted content of an `upload:<id>` ref. Anything else fails like a missing file. */
  async read(ref: string): Promise<Buffer> {
    const id = uploadIdOf(ref)
    if (id === null) throw fileError('Not an uploaded file')
    const data = await this.blobs.get(id)
    if (data === null) throw fileError('Uploaded file not found')
    let plain: Buffer
    try {
      plain = this.encryptor.decryptBytes(data)
    } catch {
      throw fileError('Uploaded file cannot be decrypted')
    }
    const headerLength = plain.readUInt32BE(0)
    return plain.subarray(4 + headerLength)
  }

  async remove(ref: string): Promise<void> {
    const id = uploadIdOf(ref)
    if (id !== null) await this.blobs.remove(id)
  }
}
