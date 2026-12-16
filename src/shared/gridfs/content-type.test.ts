import { Decimal128, Double, Int32, Long, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import {
  contentTypeFromFilename,
  fileExtension,
  inlineMediaType,
  normalizeContentType,
  previewKind,
  resolveContentType
} from './content-type'
import { bsonNumber, summarizeFile } from './file-info'

describe('content types', () => {
  it('reads extensions, ignoring folders and dot files', () => {
    expect(fileExtension('calls/2026/rec.WAV')).toBe('wav')
    expect(fileExtension('C:\\a.b\\noext')).toBe('')
    expect(fileExtension('.bashrc')).toBe('')
    expect(contentTypeFromFilename('photo.jpeg')).toBe('image/jpeg')
    expect(contentTypeFromFilename('x.unknown')).toBeNull()
  })

  it('normalises types and refuses malformed ones', () => {
    expect(normalizeContentType('Text/Plain; charset=utf-8')).toBe('text/plain')
    expect(normalizeContentType('not a type')).toBeNull()
    expect(normalizeContentType('text/plain\r\nX-Evil: 1')).toBeNull()
    expect(normalizeContentType(42)).toBeNull()
  })

  it('prefers contentType, then metadata.contentType, then the extension', () => {
    expect(resolveContentType({ contentType: 'audio/wav', filename: 'a.png' })).toEqual({
      type: 'audio/wav',
      guessed: false
    })
    expect(
      resolveContentType({ metadata: { contentType: 'image/png' }, filename: 'a.wav' })
    ).toEqual({ type: 'image/png', guessed: false })
    expect(resolveContentType({ filename: 'a.mp3' })).toEqual({
      type: 'audio/mpeg',
      guessed: true
    })
    expect(resolveContentType({ filename: 'a' })).toEqual({ type: null, guessed: false })
  })

  it('maps types to previews and serves only media inline', () => {
    expect(previewKind('image/png')).toBe('image')
    expect(previewKind('audio/x-wav')).toBe('audio')
    expect(previewKind('video/mp4')).toBe('video')
    expect(previewKind('application/json')).toBe('text')
    expect(previewKind('application/vnd.api+json')).toBe('text')
    expect(previewKind('application/pdf')).toBe('none')
    expect(previewKind('image/tiff')).toBe('none')
    expect(previewKind(null)).toBe('none')
    expect(inlineMediaType('audio/wav')).toBe('audio/wav')
    expect(inlineMediaType('text/html')).toBe('application/octet-stream')
    expect(inlineMediaType(null)).toBe('application/octet-stream')
  })
})

describe('file summaries', () => {
  it('reads any BSON number as a number', () => {
    expect(bsonNumber(5)).toBe(5)
    expect(bsonNumber(new Int32(7))).toBe(7)
    expect(bsonNumber(Long.fromNumber(1234567890123))).toBe(1234567890123)
    expect(bsonNumber(new Double(2.5))).toBe(2.5)
    expect(bsonNumber(Decimal128.fromString('42'))).toBe(42)
    expect(bsonNumber('5')).toBeNull()
    expect(bsonNumber(Number.NaN)).toBeNull()
  })

  it('summarises a file document', () => {
    const id = new ObjectId()
    const date = new Date('2026-12-01T10:00:00Z')
    expect(
      summarizeFile({
        _id: id,
        filename: 'call.wav',
        length: Long.fromNumber(3000),
        chunkSize: 261120,
        uploadDate: date,
        md5: 'abc',
        metadata: { customerId: 1 }
      })
    ).toEqual({
      id,
      filename: 'call.wav',
      length: 3000,
      chunkSize: 261120,
      uploadDate: date,
      contentType: { type: 'audio/wav', guessed: true },
      md5: 'abc',
      metadata: { customerId: 1 }
    })
    expect(summarizeFile({ _id: 1 })).toMatchObject({
      filename: '',
      length: 0,
      uploadDate: null,
      md5: null
    })
    expect(summarizeFile([1])).toBeNull()
  })
})
