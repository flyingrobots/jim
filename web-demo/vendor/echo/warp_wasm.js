/* @ts-self-types="./warp_wasm.d.ts" */

/**
 * Compare a strand suffix against its recorded base coordinate.
 *
 * The request bytes must decode as canonical-CBOR `SettlementRequest`.
 * @param {Uint8Array} request_bytes
 * @returns {Uint8Array}
 */
export function compare_settlement(request_bytes) {
    const ptr0 = passArray8ToWasm0(request_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.compare_settlement(ptr0, len0);
    return takeObject(ret);
}

/**
 * Execute a privileged scheduler/runtime control intent.
 *
 * This export is for trusted host/runtime-owner adapters. Application-facing
 * clients must not call it: application ingress uses `dispatch_intent` or
 * `dispatch_optic_intent`, product reads use `observe_optic`, and
 * `scheduler_status` remains read-only metadata. The input bytes must be a
 * packed `ControlIntentV1` EINT envelope.
 * @param {Uint8Array} control_intent_bytes
 * @returns {Uint8Array}
 */
export function dispatch_control_intent_trusted(control_intent_bytes) {
    const ptr0 = passArray8ToWasm0(control_intent_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.dispatch_control_intent_trusted(ptr0, len0);
    return takeObject(ret);
}

/**
 * Enqueue a canonical intent payload.
 *
 * Returns CBOR-encoded [`DispatchResponse`](kernel_port::DispatchResponse)
 * on success, or an error envelope.
 * @param {Uint8Array} intent_bytes
 * @returns {Uint8Array}
 */
export function dispatch_intent(intent_bytes) {
    const ptr0 = passArray8ToWasm0(intent_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.dispatch_intent(ptr0, len0);
    return takeObject(ret);
}

/**
 * Propose an intent through an explicit optic dispatch request.
 *
 * The request bytes must decode as canonical-CBOR `DispatchOpticIntentRequest`.
 * @param {Uint8Array} request_bytes
 * @returns {Uint8Array}
 */
export function dispatch_optic_intent(request_bytes) {
    const ptr0 = passArray8ToWasm0(request_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.dispatch_optic_intent(ptr0, len0);
    return takeObject(ret);
}

/**
 * Closes a session and drops its state. Closing twice is harmless.
 * @param {number} handle
 */
export function edit_close(handle) {
    wasm.edit_close(handle);
}

/**
 * Lists the receipts of every committed edit, oldest first.
 *
 * # Errors
 *
 * Throws only for a bad handle.
 * @param {number} handle
 * @returns {Array<any>}
 */
export function edit_history(handle) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
        wasm.edit_history(retptr, handle);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        if (r2) {
            throw takeObject(r1);
        }
        return takeObject(r0);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * Opens a trusted-host editing session over `text` and returns its
 * handle. State lives in memory until [`edit_close`] or page unload.
 *
 * # Errors
 *
 * Returns a string for oversized text or a failed Echo step.
 * @param {string} text
 * @returns {number}
 */
export function edit_open(text) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
        const ptr0 = passStringToWasm0(text, wasm.__wbindgen_export, wasm.__wbindgen_export2);
        const len0 = WASM_VECTOR_LEN;
        wasm.edit_open(retptr, ptr0, len0);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        if (r2) {
            throw takeObject(r1);
        }
        return r0 >>> 0;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * Proposes replacing bytes `start..end` of the text named by `basis`
 * with `replacement`. Resolves to `{ok: true, committed}` with Echo's
 * receipt and the new basis, or `{ok: false, refusal: {kind, message}}`.
 * The text is unchanged on refusal.
 *
 * # Errors
 *
 * Throws only for a bad handle. Offsets that are not whole numbers in `0..=4294967295` are refused as `bad_range`.
 * @param {number} handle
 * @param {any} basis
 * @param {number} start
 * @param {number} end
 * @param {string} replacement
 * @returns {any}
 */
export function edit_propose(handle, basis, start, end, replacement) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
        const ptr0 = passStringToWasm0(replacement, wasm.__wbindgen_export, wasm.__wbindgen_export2);
        const len0 = WASM_VECTOR_LEN;
        wasm.edit_propose(retptr, handle, addBorrowedObject(basis), start, end, ptr0, len0);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        if (r2) {
            throw takeObject(r1);
        }
        return takeObject(r0);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        heap[stack_pointer++] = undefined;
    }
}

/**
 * Reads up to `limit` bytes of the text Echo holds, from byte `offset`.
 * Returns `{ok: true, view: {basis, text, offset, truncated, totalLen}}`
 * or `{ok: false, refusal}`.
 *
 * # Errors
 *
 * Throws only for a bad handle.
 * @param {number} handle
 * @param {number} from
 * @param {number} limit
 * @returns {any}
 */
export function edit_read(handle, from, limit) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
        wasm.edit_read(retptr, handle, from, limit);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        if (r2) {
            throw takeObject(r1);
        }
        return takeObject(r0);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * Get the codec identifier from the installed registry.
 * @returns {any}
 */
export function get_codec_id() {
    const ret = wasm.get_codec_id();
    return takeObject(ret);
}

/**
 * Return registry metadata (schema hash, codec id, registry version).
 *
 * Returns CBOR-encoded [`RegistryInfo`](kernel_port::RegistryInfo).
 * @returns {Uint8Array}
 */
export function get_registry_info() {
    const ret = wasm.get_registry_info();
    return takeObject(ret);
}

/**
 * Get the registry version from the installed registry.
 * @returns {any}
 */
export function get_registry_version() {
    const ret = wasm.get_registry_version();
    return takeObject(ret);
}

/**
 * Get the schema hash (hex) from the installed registry.
 * @returns {any}
 */
export function get_schema_sha256_hex() {
    const ret = wasm.get_schema_sha256_hex();
    return takeObject(ret);
}

/**
 * Initialize the default engine kernel.
 *
 * When compiled with the `engine` feature, this creates a `WarpKernel`
 * backed by `warp-core::Engine`. Without the feature, this returns
 * a "not supported" error.
 * @returns {Uint8Array}
 */
export function init() {
    const ret = wasm.init();
    return takeObject(ret);
}

/**
 * Observe a worldline at an explicit coordinate, frame, and projection.
 *
 * The request bytes must decode as canonical-CBOR `ObservationRequest`.
 * @param {Uint8Array} request_bytes
 * @returns {Uint8Array}
 */
export function observe(request_bytes) {
    const ptr0 = passArray8ToWasm0(request_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.observe(ptr0, len0);
    return takeObject(ret);
}

/**
 * Publish the shared neighborhood-core projection for an explicit observation request.
 *
 * The request bytes must decode as canonical-CBOR `ObservationRequest`.
 * @param {Uint8Array} request_bytes
 * @returns {Uint8Array}
 */
export function observe_neighborhood_core(request_bytes) {
    const ptr0 = passArray8ToWasm0(request_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.observe_neighborhood_core(ptr0, len0);
    return takeObject(ret);
}

/**
 * Publish the local neighborhood site for an explicit observation request.
 *
 * The request bytes must decode as canonical-CBOR `ObservationRequest`.
 * @param {Uint8Array} request_bytes
 * @returns {Uint8Array}
 */
export function observe_neighborhood_site(request_bytes) {
    const ptr0 = passArray8ToWasm0(request_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.observe_neighborhood_site(ptr0, len0);
    return takeObject(ret);
}

/**
 * Observe through an explicit optic request.
 *
 * The request bytes must decode as canonical-CBOR `ObserveOpticRequest`.
 * @param {Uint8Array} request_bytes
 * @returns {Uint8Array}
 */
export function observe_optic(request_bytes) {
    const ptr0 = passArray8ToWasm0(request_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.observe_optic(ptr0, len0);
    return takeObject(ret);
}

/**
 * Produce a deterministic settlement plan for one strand.
 *
 * The request bytes must decode as canonical-CBOR `SettlementRequest`.
 * @param {Uint8Array} request_bytes
 * @returns {Uint8Array}
 */
export function plan_settlement(request_bytes) {
    const ptr0 = passArray8ToWasm0(request_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.plan_settlement(ptr0, len0);
    return takeObject(ret);
}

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
 * @returns {Uint8Array}
 */
export function scheduler_status() {
    const ret = wasm.scheduler_status();
    return takeObject(ret);
}

/**
 * Execute the deterministic settlement plan for one strand.
 *
 * The request bytes must decode as canonical-CBOR `SettlementRequest`.
 * @param {Uint8Array} request_bytes
 * @returns {Uint8Array}
 */
export function settle_strand(request_bytes) {
    const ptr0 = passArray8ToWasm0(request_bytes, wasm.__wbindgen_export);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.settle_strand(ptr0, len0);
    return takeObject(ret);
}

/**
 * Commits `before` -> `after` through one scheduler tick and returns the
 * receipt summary and the atom Echo then holds. This witnesses a committing
 * tick on wasm32.
 *
 * # Errors
 *
 * Returns the failing host step as a JS string.
 * @param {string} before
 * @param {string} after
 * @returns {any}
 */
export function witness_committing_tick(before, after) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
        const ptr0 = passStringToWasm0(before, wasm.__wbindgen_export, wasm.__wbindgen_export2);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(after, wasm.__wbindgen_export, wasm.__wbindgen_export2);
        const len1 = WASM_VECTOR_LEN;
        wasm.witness_committing_tick(retptr, ptr0, len0, ptr1, len1);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        if (r2) {
            throw takeObject(r1);
        }
        return takeObject(r0);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_number_get_91cf39c966f3690c: function(arg0, arg1) {
            const obj = getObject(arg1);
            const ret = typeof(obj) === 'number' ? obj : undefined;
            getDataViewMemory0().setFloat64(arg0 + 8 * 1, isLikeNone(ret) ? 0 : ret, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
        },
        __wbg___wbindgen_string_get_432068173ee8cef8: function(arg0, arg1) {
            const obj = getObject(arg1);
            const ret = typeof(obj) === 'string' ? obj : undefined;
            var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
            var len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        },
        __wbg___wbindgen_throw_6ea4cf636881bef8: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbg_get_b5c0d2cc90facf58: function() { return handleError(function (arg0, arg1) {
            const ret = Reflect.get(getObject(arg0), getObject(arg1));
            return addHeapObject(ret);
        }, arguments); },
        __wbg_length_184db1debc27a886: function(arg0) {
            const ret = getObject(arg0).length;
            return ret;
        },
        __wbg_new_c390db0e7d29b395: function() {
            const ret = new Array();
            return addHeapObject(ret);
        },
        __wbg_new_e207e22a7d1fce8c: function() {
            const ret = new Object();
            return addHeapObject(ret);
        },
        __wbg_new_with_length_ebd796430e86e676: function(arg0) {
            const ret = new Uint8Array(arg0 >>> 0);
            return addHeapObject(ret);
        },
        __wbg_push_f97da1bff0343d3c: function(arg0, arg1) {
            const ret = getObject(arg0).push(getObject(arg1));
            return ret;
        },
        __wbg_set_62913ec9be721822: function(arg0, arg1, arg2) {
            getObject(arg0).set(getArrayU8FromWasm0(arg1, arg2));
        },
        __wbg_set_81ca05aa4f293e0d: function() { return handleError(function (arg0, arg1, arg2) {
            const ret = Reflect.set(getObject(arg0), getObject(arg1), getObject(arg2));
            return ret;
        }, arguments); },
        __wbindgen_cast_0000000000000001: function(arg0) {
            // Cast intrinsic for `F64 -> Externref`.
            const ret = arg0;
            return addHeapObject(ret);
        },
        __wbindgen_cast_0000000000000002: function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return addHeapObject(ret);
        },
        __wbindgen_object_drop_ref: function(arg0) {
            takeObject(arg0);
        },
    };
    return {
        __proto__: null,
        "./warp_wasm_bg.js": import0,
    };
}

function addHeapObject(obj) {
    if (heap_next === heap.length) heap.push(heap.length + 1);
    const idx = heap_next;
    heap_next = heap[idx];

    heap[idx] = obj;
    return idx;
}

function addBorrowedObject(obj) {
    if (stack_pointer == 1) throw new Error('out of js stack');
    heap[--stack_pointer] = obj;
    return stack_pointer;
}

function dropObject(idx) {
    if (idx < 132) return;
    heap[idx] = heap_next;
    heap_next = idx;
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(ptr, len);
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function getObject(idx) { return heap[idx]; }

function handleError(f, args) {
    try {
        return f.apply(this, args);
    } catch (e) {
        wasm.__wbindgen_export3(addHeapObject(e));
    }
}

let heap = new Array(128).fill(undefined);
heap.push(undefined, null, true, false);

let heap_next = heap.length;

function isLikeNone(x) {
    return x === undefined || x === null;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

let stack_pointer = 128;

function takeObject(idx) {
    const ret = getObject(idx);
    dropObject(idx);
    return ret;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(ptr, len) {
    numBytesDecoded += len;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
        cachedTextDecoder.decode();
        numBytesDecoded = len;
    }
    return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasm;
function __wbg_finalize_init(instance, module) {
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = module.ok && expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;


    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('warp_wasm_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
