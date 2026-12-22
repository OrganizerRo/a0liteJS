import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { command } from "../src/core/commands.js";
import {
  after as extensionAfter,
  before as extensionBefore,
} from "../src/core/extensions.js";
import {
  answer,
  answered,
  attempt,
  busy,
  handle,
  start,
  turn,
} from "../src/core/kernel.js";

let id = 0;
const unique = (label) => `kernel-test-${label}-${++id}`;
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

test("start and handle dispatch commands and messages", async () => {
  const name = unique("command");
  const messageText = unique("message");
  const seen = [];
  command(name, "Kernel test")((args) => `command:${args}`);
  extensionAfter("core.kernel.message")((call) => {
    if (call.args[0] === messageText) {
      seen.push(call.args[0]);
    }
  });

  await start();
  assert.equal(await handle(`/${name} one two`), "command:one two");
  assert.equal(await handle(messageText), undefined);
  assert.deepEqual(seen, [messageText]);
});

test("attempt reports ordinary message errors through ui.fail", async () => {
  const text = unique("failure");
  const error = new Error(text);
  const reported = [];
  extensionAfter("core.kernel.message")((call) => {
    if (call.args[0] === text) {
      call.exception = error;
    }
  });
  extensionBefore("core.ui.fail")((call) => {
    if (call.args[0] === error) {
      reported.push(call.args[0]);
      call.result = undefined;
    }
  });

  await attempt(text);
  assert.deepEqual(reported, [error]);
});

test("answers run in order and expose their own turn handles", async () => {
  const firstText = unique("first");
  const secondText = unique("second");
  const started = deferred();
  const release = deferred();
  const order = [];
  extensionAfter("core.kernel.message")(async (call) => {
    const [text] = call.args;
    if (text === firstText) {
      order.push("first:start");
      started.resolve();
      await release.promise;
      order.push("first:end");
    } else if (text === secondText) {
      order.push("second:start");
      order.push("second:end");
    }
  });

  const first = await answer(firstText, { strict: true });
  assert.equal(turn, first);
  await started.promise;
  const second = await answer(secondText, { strict: true });

  assert.equal(turn, second);
  assert.equal(busy(), true);
  assert.deepEqual(order, ["first:start"]);
  const waitForAnswers = answered();
  release.resolve();
  await Promise.all([first.promise, second.promise, waitForAnswers]);

  assert.deepEqual(order, [
    "first:start",
    "first:end",
    "second:start",
    "second:end",
  ]);
  assert.equal(first.settled, true);
  assert.equal(second.settled, true);
  assert.equal(busy(), false);
  assert.equal(turn, second);
});

test("strict turn errors stay on the returned promise", async () => {
  const text = unique("strict-error");
  const error = new Error(text);
  extensionAfter("core.kernel.message")((call) => {
    if (call.args[0] === text) {
      call.exception = error;
    }
  });

  const task = await answer(text, { strict: true });
  await assert.rejects(task.promise, (actual) => actual === error);
  await answered();
  assert.equal(task.settled, true);
});

test("abort signals reach message handlers and settle cancelled turns", async () => {
  const text = unique("abort");
  const received = deferred();
  extensionAfter("core.kernel.message")(async (call) => {
    const [messageText, { signal }] = call.args;
    if (messageText !== text) {
      return;
    }
    received.resolve(signal);
    await new Promise((resolve) => {
      signal.addEventListener("abort", resolve, { once: true });
    });
    throw signal.reason;
  });

  const task = await answer(text, { strict: true });
  const signal = await received.promise;
  assert.equal(task.signal, signal);
  task.abort();

  await assert.rejects(task.promise, { name: "AbortError" });
  assert.equal(task.settled, true);
  assert.equal(busy(), false);
});

test("aborting a queued turn skips its handler and still settles it", async () => {
  const firstText = unique("queued-first");
  const skippedText = unique("queued-abort");
  const started = deferred();
  const release = deferred();
  const seen = [];
  extensionAfter("core.kernel.message")(async (call) => {
    const [text] = call.args;
    if (text === firstText) {
      started.resolve();
      await release.promise;
    } else if (text === skippedText) {
      seen.push(text);
    }
  });

  const first = await answer(firstText, { strict: true });
  await started.promise;
  const queued = await answer(skippedText, { strict: true });
  queued.abort();
  release.resolve();

  await first.promise;
  await assert.rejects(queued.promise, { name: "AbortError" });
  assert.equal(queued.started, false);
  assert.equal(queued.settled, true);
  assert.deepEqual(seen, []);
});

test("the compatibility signal cancels running and queued turns without native AbortController", () => {
  const kernel = new URL("../src/core/kernel.js", import.meta.url).href;
  const extensions = new URL("../src/core/extensions.js", import.meta.url).href;
  const script = `
    import assert from "node:assert/strict";
    globalThis.AbortController = undefined;
    const { answer } = await import(${JSON.stringify(kernel)});
    const { after } = await import(${JSON.stringify(extensions)});
    let ready;
    const started = new Promise((resolve) => { ready = resolve; });
    let seen = false;
    after("core.kernel.message")(async ({ args: [text, { signal }] }) => {
      if (text === "queued") { seen = true; return; }
      ready(signal);
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      signal.throwIfAborted();
    });
    const running = await answer("running", { strict: true });
    const signal = await started;
    const queued = await answer("queued", { strict: true });
    const reason = new Error("cancelled");
    let calls = 0;
    const removed = () => { throw new Error("removed listener called"); };
    signal.addEventListener("abort", removed);
    signal.removeEventListener("abort", removed);
    signal.addEventListener("abort", () => signal.removeEventListener("abort", removed));
    signal.addEventListener("abort", removed);
    signal.onabort = () => { calls += 1; };
    queued.abort();
    running.abort(reason);
    running.abort();
    await assert.rejects(running.promise, (error) => error === reason);
    await assert.rejects(queued.promise, { name: "AbortError" });
    assert.equal(signal.reason, reason);
    assert.equal(signal.aborted, true);
    assert.equal(calls, 1);
    assert.equal(seen, false);
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], { windowsHide: true });
});
