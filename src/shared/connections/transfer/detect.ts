/**
 * Entry point of the import parsers: detects the format and parses the text.
 */
import type { ImportFormatHint } from '../../types/connection-transfer'
import { MAX_IMPORT_BYTES } from '../../types/connection-transfer'
import { TRANSFER_ERROR_CODES, TransferError, stripBom, type ParsedImport } from './common'
import { isMongroveFile, parseMongroveFile } from './mongrove-file'
import { parseStudio3t } from './studio3t'
import { parseUriList } from './uri-list'

/** UTF-8 size of a string, without Node's Buffer (also runs in the renderer). */
export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length
}

function decodeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new TransferError(TRANSFER_ERROR_CODES.invalidJson, 'Invalid JSON')
  }
}

/**
 * Parses an import. `auto`: JSON with the Mongrove marker is a Mongrove file, any other JSON
 * a Studio 3T export, anything else a list of connection strings. Throws `TransferError`
 * when the whole input is unusable.
 */
export function parseImportText(text: string, hint: ImportFormatHint = 'auto'): ParsedImport {
  if (utf8Length(text) > MAX_IMPORT_BYTES) {
    throw new TransferError(TRANSFER_ERROR_CODES.tooLarge, 'Import too large')
  }
  const body = stripBom(text).trim()
  if (hint === 'uriList') return parseUriList(body)
  const looksJson = body.startsWith('{') || body.startsWith('[')
  if (hint === 'auto' && !looksJson) return parseUriList(body)
  const value = decodeJson(body)
  if (hint === 'mongrove') return parseMongroveFile(value)
  // `studio3t` and `auto`: a Mongrove file picked from the Studio 3T entry is still read.
  return isMongroveFile(value) ? parseMongroveFile(value) : parseStudio3t(value)
}
