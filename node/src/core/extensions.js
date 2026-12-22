const UNSET = Symbol("unset");
const beforeHooks = new Map();
const afterHooks = new Map();
const wrappers = new Map();
let sequence = 0;

export { UNSET };

export class Call {
  #exception = null;
  #hasException = false;

  constructor(func, args) {
    this.func = func;
    this.args = args;
    this.kwargs = {};
    this.result = UNSET;
    this._extras = {};
  }

  get exception() {
    return this.#exception;
  }

  set exception(value) {
    this.#exception = value;
    this.#hasException = value !== null;
  }

  get hasException() {
    return this.#hasException;
  }

  captureException(value) {
    this.#exception = value;
    this.#hasException = true;
  }
}

function register(registry, target, order, extension) {
  if (typeof target !== "string" || typeof extension !== "function") {
    throw new TypeError("An extension target and function are required");
  }
  if (!Number.isFinite(order)) {
    throw new TypeError("Extension order must be a finite number");
  }
  const entries = registry.get(target) ?? [];
  entries.push({ order, sequence: sequence++, extension });
  entries.sort((a, b) => a.order - b.order || a.sequence - b.sequence);
  registry.set(target, entries);
  return extension;
}

function hook(registry) {
  return (target, order = 0) => (extension) =>
    register(registry, target, order, extension);
}

export const before = hook(beforeHooks);
export const after = hook(afterHooks);
export const wrap = hook(wrappers);

function check(call) {
  if (call.hasException) {
    throw call.exception;
  }
  return call.result === UNSET ? undefined : call.result;
}

function isAsync(func) {
  return func.constructor?.name === "AsyncFunction";
}

function requireSync(extension) {
  if (isAsync(extension)) {
    throw new TypeError("Async extensions cannot wrap a synchronous function");
  }
}

export function extensible(target, func) {
  if (typeof target !== "string" || typeof func !== "function") {
    throw new TypeError("extensible requires a target and function");
  }

  if (isAsync(func)) {
    async function run(call) {
      call.result = UNSET;
      call.exception = null;
      for (const { extension } of beforeHooks.get(target) ?? []) {
        await extension(call);
      }
      check(call);
      if (call.result === UNSET) {
        try {
          call.result = await func(...call.args);
        } catch (error) {
          call.captureException(error);
        }
      }
      for (const { extension } of afterHooks.get(target) ?? []) {
        await extension(call);
      }
      return check(call);
    }

    return async function (...args) {
      const call = new Call(func, args);
      let proceed = () => run(call);
      for (const { extension } of [...(wrappers.get(target) ?? [])].reverse()) {
        const next = proceed;
        proceed = () => extension(call, next);
      }
      return await proceed();
    };
  }

  function run(call) {
    call.result = UNSET;
    call.exception = null;
    for (const { extension } of beforeHooks.get(target) ?? []) {
      requireSync(extension);
      extension(call);
    }
    check(call);
    if (call.result === UNSET) {
      try {
        call.result = func(...call.args);
      } catch (error) {
        call.captureException(error);
      }
    }
    for (const { extension } of afterHooks.get(target) ?? []) {
      requireSync(extension);
      extension(call);
    }
    return check(call);
  }

  return function (...args) {
    const call = new Call(func, args);
    let proceed = () => run(call);
    for (const { extension } of [...(wrappers.get(target) ?? [])].reverse()) {
      const next = proceed;
      proceed = () => {
        requireSync(extension);
        return extension(call, next);
      };
    }
    return proceed();
  };
}
