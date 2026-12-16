import type { InvokeChannel, InvokeRequest } from '@shared/ipc-contract'
import { AUTH_ERROR_CODES, IPC_ERROR_CODES, type IpcResult } from '@shared/types/ipc'
import { IpcRequestError } from '../../main/ipc/errors'
import {
  invokeSafely,
  type InvokeEventLike,
  type InvokeHandler,
  type InvokeUserContext,
  type IpcLogger,
  type IpcRegistrar,
  type RequestValidator
} from '../../main/ipc/handler'
import {
  CHANNEL_POLICY,
  authorize,
  type AccessLookup,
  type ShellLookup,
  type ChannelPolicy,
  type ChannelPolicyTable
} from '../policy/channel-policy'

interface Entry {
  handler: (request: unknown, event: InvokeEventLike) => unknown
  validate: (raw: unknown) => unknown
}

export interface ServerRegistrarOptions {
  accessOf: AccessLookup
  /** The SmartShell permission (default: from the user record). */
  shellOf?: ShellLookup
  policies?: ChannelPolicyTable
  log?: IpcLogger
}

/**
 * `IpcRegistrar` for server mode: handlers are registered with the same validators as in
 * Electron and invoked from WebSocket frames. Every call is, in order:
 * 1. looked up (unknown channels are invalid requests);
 * 2. validated by the channel's validator;
 * 3. authorized by the channel's policy (`CHANNEL_POLICY`) for the socket's user;
 * 4. handled, with the per-socket context in `event.user`.
 * The result is the usual `IpcResult` envelope.
 */
export class ServerRegistrar implements IpcRegistrar {
  private readonly entries = new Map<string, Entry>()
  private readonly policies: ChannelPolicyTable

  constructor(private readonly options: ServerRegistrarOptions) {
    this.policies = options.policies ?? CHANNEL_POLICY
  }

  handle<C extends InvokeChannel>(
    channel: C,
    handler: InvokeHandler<C>,
    validate: RequestValidator<C>
  ): void {
    this.entries.set(channel, {
      handler: handler as (request: unknown, event: InvokeEventLike) => unknown,
      validate
    })
  }

  has(channel: string): boolean {
    return this.entries.has(channel)
  }

  channels(): string[] {
    return [...this.entries.keys()]
  }

  invoke(
    channel: string,
    raw: unknown,
    context: InvokeUserContext | null
  ): Promise<IpcResult<unknown>> {
    return invokeSafely(
      channel,
      async () => {
        const entry = this.entries.get(channel)
        const policy = this.policies[channel as InvokeChannel] as ChannelPolicy | undefined
        if (!entry || !policy) {
          throw new IpcRequestError(IPC_ERROR_CODES.invalidRequest, 'Unknown channel')
        }
        const request = entry.validate(raw)
        authorize(
          policy,
          context?.user ?? null,
          request as InvokeRequest<InvokeChannel>,
          this.options.accessOf,
          this.options.shellOf
        )
        const event: InvokeEventLike = { senderFrame: null }
        if (context) {
          event.sender = { id: context.socketId }
          event.user = context
        }
        return await entry.handler(request, event)
      },
      this.options.log
    )
  }
}

/** The per-socket context of a request, or an `unauthenticated` error. */
export function requireUser(event: InvokeEventLike): InvokeUserContext {
  if (!event.user) {
    throw new IpcRequestError(AUTH_ERROR_CODES.unauthenticated, 'Not signed in')
  }
  return event.user
}
