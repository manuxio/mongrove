/**
 * Pure helpers for the connection dialog: validation and preparation of the config and the
 * secrets patch sent with a save or a test. No React, so they are unit-tested in Node.
 */
import {
  normalizeAuth,
  oidcNeedsTokenResource,
  requiresUsername
} from '@shared/connections/auth-mechanisms'
import { parseConnectionUri, removeUriOption, stripUriCredentials } from '@shared/connections/uri'
import type {
  ConnectionConfig,
  ConnectionSecrets,
  ConnectionSecretsPatch,
  HostPort,
  SecretName
} from '@shared/types/connection'

/** Fields that can carry a validation error. Host rows use `host.<i>` / `port.<i>`. */
export type FieldKey =
  | 'name'
  | 'hosts'
  | `host.${number}`
  | `port.${number}`
  | 'replicaSetName'
  | 'uri'
  | 'username'
  | 'x509Certificate'
  | 'oidcTokenResource'
  | 'sshHost'
  | 'sshPort'
  | 'sshUsername'
  | 'sshKeyFile'
  | 'maxTimeMS'

/** Field → i18n key (namespace `connections`) of the message. */
export type ValidationErrors = Partial<Record<FieldKey, string>>

export type DialogTab = 'general' | 'auth' | 'tls' | 'ssh' | 'advanced'

export const DIALOG_TABS: readonly DialogTab[] = ['general', 'auth', 'tls', 'ssh', 'advanced']

/** The dialog tab that shows a field. */
export function tabOfField(field: FieldKey): DialogTab {
  if (field === 'username' || field === 'x509Certificate' || field === 'oidcTokenResource') {
    return 'auth'
  }
  if (field.startsWith('ssh')) return 'ssh'
  if (field === 'maxTimeMS') return 'advanced'
  return 'general'
}

function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

function validateHost(errors: ValidationErrors, hp: HostPort, index: number): void {
  if (hp.host.trim() === '') errors[`host.${index}`] = 'validation.hostRequired'
  else if (/\s/.test(hp.host.trim())) errors[`host.${index}`] = 'validation.hostInvalid'
  if (!validPort(hp.port)) errors[`port.${index}`] = 'validation.portInvalid'
}

/** Client-side validation of a config prepared by `prepareForSave`. Empty object = valid. */
export function validateConnection(config: ConnectionConfig): ValidationErrors {
  const errors: ValidationErrors = {}
  if (config.name.trim() === '') errors.name = 'validation.nameRequired'

  if (config.kind === 'direct') {
    const first = config.hosts[0]
    if (!first) errors.hosts = 'validation.hostRequired'
    else validateHost(errors, first, 0)
  } else if (config.kind === 'replicaSet') {
    if (config.hosts.length === 0) errors.hosts = 'validation.membersRequired'
    config.hosts.forEach((hp, index) => validateHost(errors, hp, index))
    if (!config.replicaSetName?.trim()) errors.replicaSetName = 'validation.replicaSetRequired'
  } else {
    const uri = config.uri?.trim() ?? ''
    if (uri === '') errors.uri = 'validation.uriRequired'
    else if (!/^mongodb(\+srv)?:\/\//i.test(uri)) errors.uri = 'validation.uriScheme'
    else if (!parseConnectionUri(uri).ok) errors.uri = 'validation.uriInvalid'
  }

  const { auth } = config
  if (requiresUsername(auth) && !auth.username?.trim()) {
    errors.username = 'validation.usernameRequired'
  }
  if (auth.mechanism === 'MONGODB-X509' && (!config.tls.enabled || !config.tls.certificateFile)) {
    errors.x509Certificate = 'validation.x509CertificateRequired'
  }
  if (
    auth.mechanism === 'MONGODB-OIDC' &&
    auth.oidc?.flow === 'machine' &&
    oidcNeedsTokenResource(auth.oidc.environment) &&
    !auth.oidc.tokenResource?.trim()
  ) {
    errors.oidcTokenResource = 'validation.tokenResourceRequired'
  }

  if (config.ssh.enabled) {
    if (config.ssh.host.trim() === '') errors.sshHost = 'validation.hostRequired'
    if (!validPort(config.ssh.port)) errors.sshPort = 'validation.portInvalid'
    if (config.ssh.username.trim() === '') errors.sshUsername = 'validation.usernameRequired'
    if (config.ssh.auth === 'privateKey' && !config.ssh.privateKeyFile?.trim()) {
      errors.sshKeyFile = 'validation.keyFileRequired'
    }
  }

  if (
    config.maxTimeMS !== undefined &&
    (!Number.isInteger(config.maxTimeMS) || config.maxTimeMS < 0)
  ) {
    errors.maxTimeMS = 'validation.timeoutInvalid'
  }
  return errors
}

function trimOptional(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

/** Drops the `undefined` entries (= keep the stored secret). */
export function cleanSecretsPatch(patch: ConnectionSecretsPatch): ConnectionSecretsPatch {
  const out: ConnectionSecretsPatch = {}
  for (const [name, value] of Object.entries(patch) as [SecretName, string | null | undefined][]) {
    if (value !== undefined) out[name] = value
  }
  return out
}

/** Secrets parsed from a URI, as a patch that sets them. */
export function secretsToPatch(secrets: ConnectionSecrets): ConnectionSecretsPatch {
  return cleanSecretsPatch({ ...secrets })
}

/**
 * The config and secrets to send to main: trimmed values, only the hosts the kind uses and,
 * for a URI that contains credentials, the password moved into the secrets (the stored URI
 * never contains it).
 */
export function prepareForSave(
  config: ConnectionConfig,
  secrets: ConnectionSecretsPatch
): { config: ConnectionConfig; secrets: ConnectionSecretsPatch } {
  const next: ConnectionConfig = {
    ...config,
    name: config.name.trim(),
    group: trimOptional(config.group),
    hosts: config.hosts.map((hp) => ({ host: hp.host.trim(), port: hp.port })),
    replicaSetName: trimOptional(config.replicaSetName),
    auth: normalizeAuth(config.auth)
  }
  const patch = { ...secrets }

  if (next.kind === 'direct') next.hosts = next.hosts.slice(0, 1)
  if (next.kind !== 'replicaSet') next.replicaSetName = undefined
  if (next.kind === 'uri') {
    const uri = config.uri?.trim() ?? ''
    next.uri = uri
    const parsed = parseConnectionUri(uri)
    if (parsed.ok && parsed.config.auth.mechanism !== 'none') {
      // Move the authentication out of the URI: user name and mechanism properties into
      // auth, password and session token into secrets.
      next.auth = parsed.config.auth
      if (parsed.secrets.password !== undefined) patch.password = parsed.secrets.password
      if (parsed.secrets.awsSessionToken !== undefined) {
        patch.awsSessionToken = parsed.secrets.awsSessionToken
      }
      next.uri = removeUriOption(stripUriCredentials(uri) ?? uri, 'authmechanismproperties')
    }
  } else {
    next.uri = undefined
  }
  return { config: next, secrets: cleanSecretsPatch(patch) }
}
