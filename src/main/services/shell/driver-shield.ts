/**
 * Keeps the driver out of reach of SmartShell code (features/smartshell.md, rule 5).
 *
 * shell-api hands user code objects that hold driver objects: a cursor keeps the driver
 * cursor in `_cursor`, a session the driver session in `_session`, and so on. The driver
 * objects lead to the `MongoClient` (`cursor.client`, `session.client`), whose options hold
 * the connection's credentials in clear text and whose methods bypass the read-only guard.
 *
 * Every driver object that leaves the guarded service provider is wrapped in a shield: a
 * proxy that
 * - hides the members that lead to the client, the topology, the sessions or the options;
 * - hides symbol keys (except the iterators) and `constructor`;
 * - calls methods on the real object (private fields keep working) and shields what they
 *   return, so shields never hand out the object they wrap;
 * - gives callbacks shields instead of driver objects (`withTransaction(fn)`);
 * - refuses writes to the object.
 * Shields passed back to the driver (a session in the options of a call) are unwrapped.
 *
 * Plain values (documents, BSON values, dates, buffers) returned by methods go through as
 * they are: results must stay what mongosh shows.
 */

/** Members of driver objects that lead to the client, its options or its connections. */
const HIDDEN_MEMBERS = new Set([
  'client',
  'cursorClient',
  'mongoClient',
  'topology',
  's',
  'parent',
  'db',
  'collection',
  'session',
  'cursorSession',
  'serverSession',
  'sessionPool',
  'clientOptions',
  'options',
  'cursorOptions',
  'credentials',
  'pool',
  'connection',
  'server',
  'bulkOperation',
  'autoEncrypter',
  'encrypter',
  'constructor',
  '__proto__'
])

const VISIBLE_SYMBOLS = new Set<symbol>([Symbol.iterator, Symbol.asyncIterator, Symbol.toStringTag])

/** Shield → wrapped object, to unwrap arguments going back to the driver. */
const targets = new WeakMap<object, object>()
/** Wrapped object → its shield, so a value keeps one identity (`cursor.limit(1) === cursor`). */
const shields = new WeakMap<object, object>()

type AnyFunction = (...args: unknown[]) => unknown

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Values that carry no reference to the driver: shown and passed as they are. */
function isInertObject(value: object): boolean {
  if (typeof (value as { _bsontype?: unknown })._bsontype === 'string') return true
  return (
    value instanceof Date ||
    value instanceof RegExp ||
    value instanceof Error ||
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer
  )
}

/** True for a shield made by this module. */
export function isShield(value: unknown): boolean {
  return typeof value === 'object' && value !== null && targets.has(value)
}

/**
 * Replaces shields by the objects they wrap, in an argument and in the plain objects it holds
 * (the options of a call), copying only what changes. Functions (callbacks) are wrapped so
 * that they receive shields.
 */
export function unwrapArgument(value: unknown, depth = 3): unknown {
  if (typeof value === 'function') return shieldCallback(value as AnyFunction)
  if (typeof value !== 'object' || value === null) return value
  const target = targets.get(value)
  if (target) return target
  if (depth <= 0 || !isPlainObject(value)) return value
  let copy: Record<string | symbol, unknown> | null = null
  for (const key of Object.keys(value)) {
    const item = (value as Record<string, unknown>)[key]
    const unwrapped = unwrapArgument(item, depth - 1)
    if (unwrapped !== item) {
      copy ??= { ...(value as Record<string, unknown>) }
      copy[key] = unwrapped
    }
  }
  return copy ?? value
}

function unwrapArguments(args: unknown[]): unknown[] {
  return args.map((arg) => unwrapArgument(arg))
}

const callbacks = new WeakMap<AnyFunction, AnyFunction>()

/** A callback given to the driver: its arguments are shielded. */
function shieldCallback(fn: AnyFunction): AnyFunction {
  if (targets.has(fn)) return fn
  const existing = callbacks.get(fn)
  if (existing) return existing
  const wrapped = (...args: unknown[]): unknown => fn(...args.map((arg) => shieldResult(arg)))
  callbacks.set(fn, wrapped)
  return wrapped
}

/**
 * What a method of a driver object (or of the service provider) returned: promises are
 * followed, documents and BSON values go through, any other object is shielded.
 */
export function shieldResult(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return typeof value === 'function' ? shield(value) : value
  }
  if (targets.has(value)) return value
  if (value instanceof Promise) return value.then((resolved: unknown) => shieldResult(resolved))
  if (Array.isArray(value) || isPlainObject(value) || isInertObject(value)) return value
  return shield(value)
}

/** A property value of a driver object: anything that is not a plain value is shielded. */
function shieldProperty(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return typeof value === 'function' ? shield(value) : value
  }
  if (targets.has(value) || isInertObject(value)) return value
  if (value instanceof Promise) return value.then((resolved: unknown) => shieldResult(resolved))
  return shield(value)
}

function refuse(): boolean {
  return false
}

/** Wraps a driver object (or a function of one) in a shield. */
export function shield<T extends object>(value: T): T {
  const existing = shields.get(value)
  if (existing) return existing as T
  // Underscore members are internal to classes; plain objects (a resume token's `_data`)
  // keep them.
  const hideUnderscore = !isPlainObject(value) && !Array.isArray(value)
  const visible = (key: string | symbol): boolean => {
    if (typeof key === 'symbol') return VISIBLE_SYMBOLS.has(key)
    if (HIDDEN_MEMBERS.has(key)) return false
    return !(hideUnderscore && key.startsWith('_'))
  }
  const handler: ProxyHandler<T> = {
    get(target, key) {
      if (!visible(key)) return undefined
      const member: unknown = Reflect.get(target, key, target)
      if (typeof member === 'function') {
        const method = member as AnyFunction
        return (...args: unknown[]): unknown => {
          const result = method.apply(target, unwrapArguments(args))
          return result === target ? proxy : shieldResult(result)
        }
      }
      return shieldProperty(member)
    },
    has: (target, key) => visible(key) && Reflect.has(target, key),
    ownKeys: (target) => Reflect.ownKeys(target).filter(visible),
    getOwnPropertyDescriptor(target, key) {
      if (!visible(key)) return undefined
      const descriptor: PropertyDescriptor | undefined = Reflect.getOwnPropertyDescriptor(
        target,
        key
      )
      if (!descriptor) return undefined
      if ('value' in descriptor) descriptor.value = shieldProperty(descriptor.value)
      if (descriptor.get) descriptor.get = undefined
      if (descriptor.set) descriptor.set = undefined
      return descriptor
    },
    // No driver class (and its static members) is reachable through a shield; plain objects
    // and arrays keep their built-in prototype.
    getPrototypeOf: (target) => (hideUnderscore ? null : Reflect.getPrototypeOf(target)),
    set: refuse,
    defineProperty: refuse,
    deleteProperty: refuse,
    setPrototypeOf: refuse,
    preventExtensions: refuse
  }
  if (typeof value === 'function') {
    const fn = value as unknown as AnyFunction
    handler.apply = (_target, thisArg, args: unknown[]) =>
      shieldResult(fn.apply(unwrapArgument(thisArg), unwrapArguments(args)))
    handler.construct = () => {
      throw new TypeError('Not allowed in the SmartShell')
    }
  }
  const proxy = new Proxy(value, handler)
  shields.set(value, proxy)
  targets.set(proxy, value)
  return proxy
}
