const dispatchAbort = Symbol("dispatchAbort");

class CompatibilitySignal {
  #listeners = new Set();
  #aborted = false;
  #reason;

  constructor() {
    this.onabort = null;
  }

  get aborted() {
    return this.#aborted;
  }

  get reason() {
    return this.#reason;
  }

  addEventListener(type, listener) {
    if (type === "abort" && listener) {
      this.#listeners.add(listener);
    }
  }

  removeEventListener(type, listener) {
    if (type === "abort") {
      this.#listeners.delete(listener);
    }
  }

  throwIfAborted() {
    if (this.aborted) {
      throw this.reason;
    }
  }

  [dispatchAbort](reason) {
    if (this.aborted) {
      return;
    }
    this.#aborted = true;
    this.#reason = reason;
    const event = { type: "abort", target: this, currentTarget: this };
    const notify = (listener) => {
      if (!listener) {
        return;
      }
      try {
        if (typeof listener === "function") {
          listener.call(this, event);
        } else if (typeof listener.handleEvent === "function") {
          listener.handleEvent(event);
        }
      } catch (error) {
        process.nextTick(() => { throw error; });
      }
    };
    for (const listener of [...this.#listeners]) {
      if (this.#listeners.has(listener)) {
        notify(listener);
      }
    }
    notify(this.onabort);
    this.#listeners.clear();
  }
}

class CompatibilityController {
  constructor() {
    this.signal = new CompatibilitySignal();
  }

  abort(reason) {
    if (reason === undefined) {
      reason = new Error("This operation was aborted");
      reason.name = "AbortError";
    }
    this.signal[dispatchAbort](reason);
  }
}

const NativeController = globalThis.AbortController;
export const AbortControllerForTurn = NativeController && "reason" in new NativeController().signal
  ? NativeController
  : CompatibilityController;
