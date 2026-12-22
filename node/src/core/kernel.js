import { runCommand } from "./commands.js";
import { AbortControllerForTurn } from "./abort.js";
import { extensible } from "./extensions.js";
import { fail } from "./ui.js";

let queue = Promise.resolve();
export let turn = null;

export class Turn {
  #controller = new AbortControllerForTurn();

  constructor(previous, execute) {
    this.started = false;
    this.settled = false;
    this._extras = {};
    this.promise = previous.then(async () => {
      try {
        if (this.#controller.signal.aborted) {
          throw this.#controller.signal.reason;
        }
        this.started = true;
        return await execute(this.#controller.signal);
      } finally {
        this.settled = true;
      }
    });
    turn = this;
    queue = this.promise.then(
      () => undefined,
      () => undefined,
    );
  }

  get signal() {
    return this.#controller.signal;
  }

  abort(reason) {
    if (!this.settled) {
      this.#controller.abort(reason);
    }
  }
}

export const start = extensible("core.kernel.start", async () => {});

export const message = extensible("core.kernel.message", async (text, options = {}) => {});

export const handle = extensible("core.kernel.handle", async (text, options = {}) => {
  if (text.startsWith("/")) {
    return runCommand(text);
  }
  return message(text, options);
});

export const attempt = extensible("core.kernel.attempt", async (text, options = {}) => {
  try {
    await handle(text, options);
  } catch (error) {
    if (options.signal?.aborted || error?.name === "AbortError") {
      throw error;
    }
    fail(error);
  }
});

export const busy = extensible(
  "core.kernel.busy",
  () => turn !== null && !turn.settled,
);

export const answered = extensible("core.kernel.answered", async () => {
  const current = turn;
  if (current) {
    await current.promise.then(
      () => undefined,
      () => undefined,
    );
  }
});

export const answer = extensible(
  "core.kernel.answer",
  async (text, { strict = false } = {}) => {
    const previous = queue;
    return new Turn(previous, (signal) =>
      strict ? message(text, { signal }) : attempt(text, { signal }),
    );
  },
);
