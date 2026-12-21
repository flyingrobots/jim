/* tslint:disable */
/* eslint-disable */

/**
 * Compare a strand suffix against its recorded base coordinate.
 *
 * The request bytes must decode as canonical-CBOR `SettlementRequest`.
 */
export function compare_settlement(request_bytes: Uint8Array): Uint8Array;

/**
 * Execute a privileged scheduler/runtime control intent.
 *
 * This export is for trusted host/runtime-owner adapters. Application-facing
 * clients must not call it: application ingress uses `dispatch_intent` or
 * `dispatch_optic_intent`, product reads use `observe_optic`, and
 * `scheduler_status` remains read-only metadata. The input bytes must be a
 * packed `ControlIntentV1` EINT envelope.
 */
export function dispatch_control_intent_trusted(control_intent_bytes: Uint8Array): Uint8Array;

/**
 * Enqueue a canonical intent payload.
 *
 * Returns CBOR-encoded [`DispatchResponse`](kernel_port::DispatchResponse)
 * on success, or an error envelope.
 */
export function dispatch_intent(intent_bytes: Uint8Array): Uint8Array;

/**
 * Propose an intent through an explicit optic dispatch request.
 *
 * The request bytes must decode as canonical-CBOR `DispatchOpticIntentRequest`.
 */
export function dispatch_optic_intent(request_bytes: Uint8Array): Uint8Array;

/**
 * Closes a session and drops its state. Closing twice is harmless.
 */
export function edit_close(handle: number): void;

/**
 * Lists the receipts of every committed edit, oldest first.
 *
 * # Errors
 *
 * Throws only for a bad handle.
 */
export function edit_history(handle: number): Array<any>;

/**
 * Opens a trusted-host editing session over `text` and returns its
 * handle. State lives in memory until [`edit_close`] or page unload.
 *
 * # Errors
 *
 * Returns a string for oversized text or a failed Echo step.
 */
export function edit_open(text: string): number;

/**
 * Proposes replacing bytes `start..end` of the text named by `basis`
 * with `replacement`. Resolves to `{ok: true, committed}` with Echo's
 * receipt and the new basis, or `{ok: false, refusal: {kind, message}}`.
 * The text is unchanged on refusal.
 *
 * # Errors
 *
 * Throws only for a bad handle. Offsets that are not whole numbers in `0..=4294967295` are refused as `bad_range`.
 */
export function edit_propose(handle: number, basis: any, start: number, end: number, replacement: string): any;

/**
 * Reads up to `limit` bytes of the text Echo holds, from byte `offset`.
 * Returns `{ok: true, view: {basis, text, offset, truncated, totalLen}}`
 * or `{ok: false, refusal}`.
 *
 * # Errors
 *
 * Throws only for a bad handle.
 */
export function edit_read(handle: number, from: number, limit: number): any;

/**
 * Get the codec identifier from the installed registry.
 */
export function get_codec_id(): any;

/**
 * Return registry metadata (schema hash, codec id, registry version).
 *
 * Returns CBOR-encoded [`RegistryInfo`](kernel_port::RegistryInfo).
 */
export function get_registry_info(): Uint8Array;

/**
 * Get the registry version from the installed registry.
 */
export function get_registry_version(): any;

/**
 * Get the schema hash (hex) from the installed registry.
 */
export function get_schema_sha256_hex(): any;

/**
 * Initialize the default engine kernel.
 *
 * When compiled with the `engine` feature, this creates a `WarpKernel`
 * backed by `warp-core::Engine`. Without the feature, this returns
 * a "not supported" error.
 */
export function init(): Uint8Array;

/**
 * Observe a worldline at an explicit coordinate, frame, and projection.
 *
 * The request bytes must decode as canonical-CBOR `ObservationRequest`.
 */
export function observe(request_bytes: Uint8Array): Uint8Array;

/**
 * Publish the shared neighborhood-core projection for an explicit observation request.
 *
 * The request bytes must decode as canonical-CBOR `ObservationRequest`.
 */
export function observe_neighborhood_core(request_bytes: Uint8Array): Uint8Array;

/**
 * Publish the local neighborhood site for an explicit observation request.
 *
 * The request bytes must decode as canonical-CBOR `ObservationRequest`.
 */
export function observe_neighborhood_site(request_bytes: Uint8Array): Uint8Array;

/**
 * Observe through an explicit optic request.
 *
 * The request bytes must decode as canonical-CBOR `ObserveOpticRequest`.
 */
export function observe_optic(request_bytes: Uint8Array): Uint8Array;

/**
 * Produce a deterministic settlement plan for one strand.
 *
 * The request bytes must decode as canonical-CBOR `SettlementRequest`.
 */
export function plan_settlement(request_bytes: Uint8Array): Uint8Array;

/**
 * Return the current read-only scheduler status envelope.
 *
 * The returned bytes are canonical-CBOR encoded
 * [`SchedulerStatus`](kernel_port::SchedulerStatus) metadata. Callers should
 * decode the returned `Uint8Array` as `SchedulerStatus` and treat it as an
 * observation-only snapshot of scheduler lifecycle state; it does not advance
 * the runtime or mutate scheduler policy.
 *
 * Returns a `NOT_INITIALIZED` ABI error envelope until a kernel has been
 * installed via [`init`].
 */
export function scheduler_status(): Uint8Array;

/**
 * Execute the deterministic settlement plan for one strand.
 *
 * The request bytes must decode as canonical-CBOR `SettlementRequest`.
 */
export function settle_strand(request_bytes: Uint8Array): Uint8Array;

/**
 * Commits `before` -> `after` through one scheduler tick and returns the
 * receipt summary and the atom Echo then holds. This witnesses a committing
 * tick on wasm32.
 *
 * # Errors
 *
 * Returns the failing host step as a JS string.
 */
export function witness_committing_tick(before: string, after: string): any;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly compare_settlement: (a: number, b: number) => number;
    readonly dispatch_control_intent_trusted: (a: number, b: number) => number;
    readonly dispatch_intent: (a: number, b: number) => number;
    readonly dispatch_optic_intent: (a: number, b: number) => number;
    readonly edit_close: (a: number) => void;
    readonly edit_history: (a: number, b: number) => void;
    readonly edit_open: (a: number, b: number, c: number) => void;
    readonly edit_propose: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly edit_read: (a: number, b: number, c: number, d: number) => void;
    readonly get_codec_id: () => number;
    readonly get_registry_info: () => number;
    readonly get_registry_version: () => number;
    readonly get_schema_sha256_hex: () => number;
    readonly init: () => number;
    readonly observe: (a: number, b: number) => number;
    readonly observe_neighborhood_core: (a: number, b: number) => number;
    readonly observe_neighborhood_site: (a: number, b: number) => number;
    readonly observe_optic: (a: number, b: number) => number;
    readonly plan_settlement: (a: number, b: number) => number;
    readonly scheduler_status: () => number;
    readonly settle_strand: (a: number, b: number) => number;
    readonly witness_committing_tick: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export3: (a: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
