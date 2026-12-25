/**
 * Shared test scaffolding for `@deepseek-ai/dsh-course` host unit tests:
 * forkable in-memory `SessionDataService` and typed stub `Agent` factory.
 * @module @deepseek-ai/dsh-course/tests/helpers
 */

import { vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, Inbox, Model, ModelSelection } from '@deepseek-ai/dsh-agent'
import { checkSessionLog } from '@deepseek-ai/dsh-session'
import type { Session, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import { ArraySessionData, buildForkCreation, SessionDataService } from '@deepseek-ai/dsh-session-data'
import type { SessionData, SessionDataCreateOptions, SessionForkOptions } from '@deepseek-ai/dsh-session-data'

/** Array-backed SessionData wired to {@link MemoryTestSessionDataService} so `readonlyView().fork()` runs real `buildForkCreation`. */
export class ForkableArraySessionData extends ArraySessionData {
  override fork(childId: SessionId, options: SessionForkOptions): Promise<SessionData> {
    const created = buildForkCreation(this, childId, options)
    return this.service.create(created.header, created.options)
  }
}

/** Minimal in-memory `SessionDataService` enabling real `ReadonlySessionData.fork(...)` in tests. */
export class MemoryTestSessionDataService extends SessionDataService {
  protected override createData(
    header: SessionHeader,
    options: SessionDataCreateOptions,
  ): Promise<SessionData> {
    const log = checkSessionLog(
      header.id,
      header,
      options.seed,
      options.inheritedEventCount,
      'snapshot',
    )
    return Promise.resolve(new ForkableArraySessionData(log, this))
  }

  override open(): Promise<never> {
    return Promise.reject(new Error('open not used in course tests'))
  }
}

/**
 * Create a minimal typed stub `Agent` with spyable `cancel`, `followup`, `inject`,
 * `inbox.clear`, and `model.select` hooks.
 * @param ctx - Cordis context owning the agent.
 * @param session - live Session attached to the agent.
 * @param statusOrSelection - initial agent status (`'idle' | 'running'`) or initial `ModelSelection`.
 * @returns stub agent and spy handles.
 */
export function makeStubAgent(
  ctx: Context,
  session: Session,
  statusOrSelection: 'idle' | 'running' | ModelSelection = 'idle',
) {
  const status: 'idle' | 'running' = typeof statusOrSelection === 'string' ? statusOrSelection : 'idle'
  let selected: ModelSelection | undefined = typeof statusOrSelection === 'string' ? undefined : statusOrSelection
  const select = vi.fn<Model['select']>((next) => {
    selected = next
  })
  const cancel = vi.fn<Agent['cancel']>()
  const followup = vi.fn<Agent['followup']>()
  const inject = vi.fn<Agent['inject']>()
  const inboxClear = vi.fn<Inbox['clear']>()
  const model: Model = {
    current: () => selected,
    select,
  }
  const inbox: Inbox = {
    nextTurn: [],
    nextStep: [],
    clear: inboxClear,
    append: () => {},
    prepend: () => {},
    replace: () => false,
    remove: () => false,
    splice: () => [],
  }
  const agent: Agent = {
    id: session.id,
    options: {},
    session,
    model,
    inbox,
    status,
    ctx,
    cancel,
    wake: () => {},
    whenIdle: () => Promise.resolve(),
    followup,
    steer: () => {},
    inject,
    send: () => {},
    runMaintenance: task => task(new AbortController().signal),
  }
  return { agent, cancel, followup, inject, inboxClear, select }
}
