import type { MongoClientOptions } from 'mongodb'
import { describe, expect, it } from 'vitest'
import { applyAuthCallbacks } from './auth-callbacks'

describe('applyAuthCallbacks', () => {
  it('turns an AWS access key into a credential provider', async () => {
    const options: MongoClientOptions = { authMechanism: 'MONGODB-AWS' }
    applyAuthCallbacks(options, {
      aws: { accessKeyId: 'AKID', secretAccessKey: 'shh', sessionToken: 'tok' }
    })
    const provider = options.authMechanismProperties?.AWS_CREDENTIAL_PROVIDER
    expect(await provider?.()).toEqual({
      accessKeyId: 'AKID',
      secretAccessKey: 'shh',
      sessionToken: 'tok'
    })
  })

  it('turns an OIDC access token into a callback and keeps other properties', async () => {
    const options: MongoClientOptions = { authMechanismProperties: { ALLOWED_HOSTS: ['*'] } }
    applyAuthCallbacks(options, { oidcAccessToken: 'access' })
    expect(options.authMechanismProperties?.ALLOWED_HOSTS).toEqual(['*'])
    const callback = options.authMechanismProperties?.OIDC_CALLBACK
    expect(callback).toBeTypeOf('function')
    expect(
      (await callback?.({ version: 1, timeoutContext: AbortSignal.timeout(1000) }))?.accessToken
    ).toBe('access')
  })

  it('changes nothing without data', () => {
    const options: MongoClientOptions = {}
    applyAuthCallbacks(options, undefined)
    expect(options).toEqual({})
  })
})
