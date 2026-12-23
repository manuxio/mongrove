// Run by the key Job (templates/key-job.yaml) before every install and upgrade: creates the
// Secret with MONGROVE_SECRET_KEY if it does not exist, and never changes an existing one.
// The key is copied from the Secrets of earlier installs (SOURCES) when they have one,
// otherwise it is random. The key is never printed.
/* global AbortSignal, Buffer, console, fetch, process */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'

const KEY = 'MONGROVE_SECRET_KEY'
const { NAMESPACE, TARGET, SOURCES, RELEASE, MANAGED_BY } = process.env
const token = readFileSync('/var/run/secrets/kubernetes.io/serviceaccount/token', 'utf8').trim()
const url = `https://kubernetes.default.svc/api/v1/namespaces/${NAMESPACE}/secrets`

async function call(path, init = {}) {
  const response = await fetch(url + path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(20_000)
  })
  return { status: response.status, body: await response.json() }
}

/** The Secret, or null when it does not exist. Any other answer stops the Job. */
async function read(name) {
  const { status, body } = await call(`/${name}`)
  if (status === 404) return null
  if (status !== 200) throw new Error(`cannot read the Secret ${name}: ${status} ${body.message}`)
  return body
}

async function main() {
  const current = await read(TARGET)
  if (current) {
    if (!current.data?.[KEY]) throw new Error(`the Secret ${TARGET} exists without ${KEY}`)
    console.log(`${TARGET} already exists: key kept`)
    return
  }
  let key
  let origin = 'generated'
  for (const name of SOURCES.split(',')) {
    const source = await read(name)
    const owner = source?.metadata.annotations?.['meta.helm.sh/release-name']
    // Never the key of another release in the same namespace.
    if (!source?.data?.[KEY] || (owner && owner !== RELEASE)) continue
    key = source.data[KEY]
    origin = `copied from ${name}`
    break
  }
  // Secret data is base64 of the variable's text, which is itself base64 of 32 bytes.
  key ??= Buffer.from(randomBytes(32).toString('base64')).toString('base64')
  const { status, body } = await call('', {
    method: 'POST',
    body: JSON.stringify({
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: {
        name: TARGET,
        // Ownership marks: Helm can adopt the Secret if secret.secretKey is set later.
        labels: {
          'app.kubernetes.io/managed-by': MANAGED_BY,
          'app.kubernetes.io/part-of': 'mongrove'
        },
        annotations: {
          'meta.helm.sh/release-name': RELEASE,
          'meta.helm.sh/release-namespace': NAMESPACE,
          'helm.sh/resource-policy': 'keep'
        }
      },
      type: 'Opaque',
      data: { [KEY]: key }
    })
  })
  // 409: created by a parallel run meanwhile.
  if (status !== 201 && status !== 409) {
    throw new Error(`cannot create the Secret ${TARGET}: ${status} ${body.message}`)
  }
  console.log(
    status === 409 ? `${TARGET} already exists: key kept` : `${TARGET} created: key ${origin}`
  )
}

main().catch((error) => {
  console.error(`[key] ${error.message}`, error.cause?.message ?? '')
  process.exit(1)
})
