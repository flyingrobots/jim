import {
  HistoryBudget, HistoryCodes, HistoryCoverage, followsHistoryEntry, HistoryKinds, obstructHistory,
  type Coverage, type EchoHistoryPort, type HistoryDirection, type HistoryEntry, type HistoryGrant,
  type HistoryPage, type HistoryRequest,
} from '../../ports/echo-history.js';
import type { WorkspaceTextReadingCache } from './workspace-text-reading-cache.js';
import type { WorkspaceModel } from './model.js';
import type { WorkspaceRuntimeMsg } from './workspace-runtime-dependencies.js';
import { WorkspaceMessageTypes } from './msg.js';
import { hasPendingProductionTextProposal, WorkspaceTextAuthorityKinds } from './workspace-text-authority.js';
import { WorkspaceTextResultKinds } from './workspace-text-results.js';

interface Activation extends HistoryGrant {
  readonly bufferId: string;
}

interface Traversal {
  readonly direction: HistoryDirection;
  readonly resume: NonNullable<HistoryRequest['resume']>;
  readonly coverage: Coverage;
  readonly last?: HistoryEntry;
}

function validLimit(limit: number) {
  return Number.isInteger(limit) && limit >= HistoryBudget.Min && limit <= HistoryBudget.Rows;
}

function activeHead(model: WorkspaceModel, activation: Activation) {
  const authority = model.textAuthority;
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened) return undefined;
  const missingStatus = authority.pendingClientSeq !== undefined && authority.pendingIntentStatus == null;
  if (missingStatus || hasPendingProductionTextProposal(authority) || authority.unobservedTextBasis) return undefined;
  return observedHead(authority.cache, activation);
}

function observedHead(cache: WorkspaceTextReadingCache | undefined, activation: Activation) {
  if (!cache || cache.bufferId !== activation.bufferId) return undefined;
  const basis = cache.materialization.key.basis;
  if (basis.worldlineId !== activation.worldlineId || basis.headId !== cache.textBasis.basisHeadId) return undefined;
  return basis.headId;
}

function matchesActive(model: WorkspaceModel, activation: Activation) {
  return model.activeBufferId === activation.bufferId
    && model.textAuthority.kind === WorkspaceTextAuthorityKinds.Opened
    && model.textAuthority.bufferId === activation.bufferId;
}

function acceptedOpen(previous: WorkspaceModel, msg: WorkspaceRuntimeMsg): Activation | undefined {
  if (msg.type !== WorkspaceMessageTypes.TextOpenResult || msg.result.kind !== WorkspaceTextResultKinds.Opened) return;
  const pending = previous.textAuthority;
  if (pending.kind !== WorkspaceTextAuthorityKinds.PendingOpen || pending.requestId !== msg.requestId) return;
  return msg.result.history ? { ...msg.result.history, bufferId: msg.result.bufferId } : undefined;
}

function continues(previous: HistoryEntry | undefined, page: HistoryPage) {
  const first = page.rows.at(0);
  return !first || followsHistoryEntry(previous, first, page.direction);
}

function observed(page: HistoryPage, coverage: Coverage) {
  const { historyBinding: _grant, next, coverage: providerCoverage, ...evidence } = page;
  const { bufferId, worldlineId, basisHeadId, frontier } = page;
  return {
    ...evidence, coverage, providerCoverage, exhausted: next === null, applicable: true,
    live: { bufferId, worldlineId, basisHeadId, frontier },
  } as const;
}

/** One active view. Never cache grants or continuations in buffer records. */
export class WorkspaceHistory {
  readonly #port?: EchoHistoryPort;
  #active?: Activation;
  #head?: string;
  #pending?: HistoryRequest;
  #traversal?: Traversal;

  constructor(port?: EchoHistoryPort) {
    this.#port = port;
  }

  /** Called after each production update, including cached switches and clears. */
  synchronize(previous: WorkspaceModel, msg: WorkspaceRuntimeMsg, current: WorkspaceModel) {
    const opened = acceptedOpen(previous, msg);
    if (opened) {
      void this.close();
      this.#active = opened;
    }
    if (!this.#active) return;
    if (!matchesActive(current, this.#active)) {
      void this.close();
      return;
    }
    const head = activeHead(current, this.#active);
    if (head !== this.#head) {
      this.#invalidate();
      this.#head = head;
    }
  }

  async close() {
    const active = this.#active;
    this.#invalidate();
    this.#active = undefined;
    this.#head = undefined;
    if (active) await this.#port?.release(active.historyBinding);
  }

  #invalidate() {
    this.#pending = undefined;
    this.#traversal = undefined;
  }

  start(direction: HistoryDirection, limit: number) {
    return this.#read(direction, limit);
  }

  async resume(limit: number) {
    const prior = this.#traversal;
    if (!prior) return obstructHistory(HistoryCodes.Stale);
    return this.#read(prior.direction, limit, prior);
  }

  async #read(direction: HistoryDirection, limit: number, prior?: Traversal) {
    if (!validLimit(limit)) return obstructHistory(HistoryCodes.Invalid);
    if (!this.#port || !this.#active || !this.#head) return obstructHistory(HistoryCodes.Unavailable);
    const request = {
      ...this.#active, basisHeadId: this.#head, direction, limit,
      ...(prior ? { resume: prior.resume } : {}),
    };
    // Object identity distinguishes even identical requests after A → B → A.
    this.#invalidate();
    this.#pending = request;
    const page = await this.#port.read(request);
    if (this.#pending !== request) return obstructHistory(HistoryCodes.Stale);
    this.#pending = undefined;
    if (page.kind === HistoryKinds.Obstructed) return page;
    return this.#publish(page, prior);
  }

  #publish(page: HistoryPage, prior?: Traversal) {
    if (!continues(prior?.last, page)) return obstructHistory(HistoryCodes.Invalid);
    // The provider reports cumulative coverage but uses incomplete both for
    // remaining work and for loss. Preserve the weakest observation separately.
    const coverage = prior?.coverage === HistoryCoverage.Incomplete ? prior.coverage : page.coverage;
    if (page.next !== null) {
      this.#traversal = {
        direction: page.direction, resume: { frontier: page.frontier, handle: page.next },
        coverage, last: page.rows.at(-1) ?? prior?.last,
      };
    }
    return observed(page, coverage);
  }
}
