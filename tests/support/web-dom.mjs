export function installFakeDom(fillText = () => {}) {
  const ctxCalls = { fills: 0, columns: new Set(), rows: new Set() };
  const listeners = new Map();
  const keys = new Set();
  const textarea = new class extends EventTarget {
    style = {};
    addEventListener(t, f, options) { keys.add(f); super.addEventListener(t, f, options); }
    removeEventListener(t, f, options) { keys.delete(f); super.removeEventListener(t, f, options); }
    focus() { this.focused = true; }
    remove() { this.removed = true; }
  }();
  const send = (name, event) => textarea.dispatchEvent(Object.assign(new Event(name, { cancelable: true }), event));
  const canvas = {
    style: {},
    width: 0,
    height: 0,
    addEventListener: (t, f) => listeners.set(t, f),
    removeEventListener: (t) => listeners.delete(t),
    getContext: () => ({
      setTransform() {},
      fillRect: (x, y) => {
        ctxCalls.columns.add(x);
        ctxCalls.rows.add(y);
        ctxCalls.fills += 1;
      },
      fillText,
      beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    }),
  };
  const observers = [];
  globalThis.window = {
    devicePixelRatio: 1,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout,
  };
  globalThis.document = { createElement: (tag) => tag === 'textarea' ? textarea : canvas };
  globalThis.ResizeObserver = class {
    constructor(cb) {
      this.cb = cb;
      this.observing = [];
      observers.push(this);
    }
    observe(el) {
      this.observing.push(el);
    }
    disconnect() {
      this.observing = [];
    }
  };
  const container = {
    clientWidth: 840,
    clientHeight: 340,
    // A transformed container reports a different rectangle than its layout box.
    getBoundingClientRect: () => ({ width: 100, height: 100 }),
    children: ['Loading'],
    replaceChildren(el) { this.children = []; this.appendChild(el); },
    appendChild(el) { this.children.push(el); el.parentElement = this; },
  };
  return { ctxCalls, observers, container, listeners, canvas, keys, textarea, send };
}
