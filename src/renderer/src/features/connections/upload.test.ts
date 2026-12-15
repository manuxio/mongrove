import { describe, expect, it } from 'vitest'
import { dataUrlBase64, isUploadRef, MAX_UPLOAD_BYTES, uploadKindFor } from './upload'

describe('upload helpers', () => {
  it('recognises upload refs', () => {
    expect(isUploadRef('upload:abc')).toBe(true)
    expect(isUploadRef('C:/certs/ca.pem')).toBe(false)
    expect(isUploadRef(undefined)).toBe(false)
  })

  it('maps file kinds to upload kinds', () => {
    expect(uploadKindFor('sshKey')).toBe('sshKey')
    expect(uploadKindFor('pem')).toBe('pem')
    expect(uploadKindFor('any')).toBe('pem')
  })

  it('takes the base64 part of a data URL', () => {
    expect(dataUrlBase64('data:application/x-pem-file;base64,QUJD')).toBe('QUJD')
    expect(dataUrlBase64('data:;base64,')).toBe('')
    expect(dataUrlBase64('nonsense')).toBe('')
  })

  it('limits uploads to 1 MiB', () => {
    expect(MAX_UPLOAD_BYTES).toBe(1048576)
  })
})
