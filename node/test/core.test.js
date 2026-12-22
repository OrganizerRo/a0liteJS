import assert from "node:assert/strict";
import test from "node:test";
import { command, findCommand, runCommand } from "../src/core/commands.js";
import { after, before, extensible, wrap } from "../src/core/extensions.js";

let targetNumber = 0;
const target = (name) => `test.${name}.${++targetNumber}`;

test("before and after hooks preserve side, order and registration order", () => {
  const name = target("ordering");
  const seen = [];
  const greet = extensible(name, (who) => `hello ${who}`);

  after(name, 5)((call) => seen.push("after 5"));
  after(name, 0)((call) => seen.push("after 0 first"));
  after(name, 0)((call) => seen.push("after 0 second"));
  before(name, 5)((call) => seen.push("before 5"));
  before(name, 0)((call) => seen.push("before 0"));

  assert.equal(greet("Ada"), "hello Ada");
  assert.deepEqual(seen, [
    "before 0",
    "before 5",
    "after 0 first",
    "after 0 second",
    "after 5",
  ]);
});

test("hooks can change arguments, results and call-local extras", () => {
  const name = target("call-state");
  const extras = [];
  const join = extensible(name, (left, right) => `${left} ${right}`);

  before(name)((call) => {
    call.args = ["hello", "world"];
    call._extras.note = "call-local";
  });
  after(name)((call) => {
    extras.push(call._extras);
    call.result += "!";
  });

  assert.equal(join("ignored", "input"), "hello world!");
  assert.equal(join("ignored", "input"), "hello world!");
  assert.deepEqual(extras, [
    { note: "call-local" },
    { note: "call-local" },
  ]);
  assert.notEqual(extras[0], extras[1]);
});

test("a before hook can set a result and skip the original", () => {
  const name = target("skip");
  let called = false;
  const original = extensible(name, () => {
    called = true;
  });

  before(name)((call) => {
    call.result = undefined;
  });

  assert.equal(original(), undefined);
  assert.equal(called, false);
});

test("the call exposes the original function without replacing it", () => {
  const name = target("original-function");
  const greet = extensible(name, (who) => `hello ${who}`);

  before(name)((call) => {
    call.func = () => "replacement";
  });

  assert.equal(greet("Ada"), "hello Ada");
});

test("synchronous targets reject async hooks", () => {
  const name = target("sync-hook");
  const run = extensible(name, () => "ok");
  before(name)(async () => {});

  assert.throws(run, {
    message: "Async extensions cannot wrap a synchronous function",
  });
});

test("original errors reach after hooks and can be cleared there", () => {
  const name = target("errors");
  const error = new Error("original");
  let seen;
  const fail = extensible(name, () => {
    throw error;
  });

  after(name)((call) => {
    seen = call.exception;
    call.exception = null;
    call.result = "recovered";
  });

  assert.equal(fail(), "recovered");
  assert.equal(seen, error);
});

test("errors in before hooks bypass after hooks but reach wrappers", () => {
  const name = target("hook-error");
  const error = new Error("before");
  const seen = [];
  const run = extensible(name, () => "unused");

  wrap(name)((call, proceed) => {
    seen.push("outer");
    try {
      return proceed();
    } finally {
      seen.push("finally");
    }
  });
  before(name)(() => {
    throw error;
  });
  after(name)(() => seen.push("after"));

  assert.throws(run, (actual) => actual === error);
  assert.deepEqual(seen, ["outer", "finally"]);
});

test("wrappers nest by order and can proceed more than once", () => {
  const name = target("wrappers");
  const seen = [];
  const greet = extensible(name, () => {
    seen.push("function");
    return "hi";
  });

  wrap(name, 0)((call, proceed) => {
    seen.push("outer in");
    const result = proceed();
    seen.push("outer out");
    return `${result}!`;
  });
  wrap(name, 1)((call, proceed) => {
    seen.push("inner in");
    const first = proceed();
    const second = proceed();
    seen.push("inner out");
    return first + second;
  });

  assert.equal(greet(), "hihi!");
  assert.deepEqual(seen, [
    "outer in",
    "inner in",
    "function",
    "function",
    "inner out",
    "outer out",
  ]);
});

test("async calls accept sync and async hooks and async wrappers", async () => {
  const name = target("async");
  const seen = [];
  const greet = extensible(name, async (who) => `hello ${who}`);

  before(name)((call) => {
    call.args = ["Ada"];
  });
  after(name)((call) => {
    call.result += "!";
  });
  after(name, 1)(async (call) => {
    await Promise.resolve();
    call.result = call.result.toUpperCase();
  });
  wrap(name)(async (call, proceed) => {
    seen.push("in");
    const result = await proceed();
    seen.push("out");
    return result;
  });

  assert.equal(await greet("ignored"), "HELLO ADA!");
  assert.deepEqual(seen, ["in", "out"]);
});

test("async after hooks see the original rejection before it is rethrown", async () => {
  const name = target("async-error");
  const error = new Error("rejected");
  let seen;
  const fail = extensible(name, async () => {
    throw error;
  });

  after(name)(async (call) => {
    await Promise.resolve();
    seen = call.exception;
  });

  await assert.rejects(fail(), (actual) => actual === error);
  assert.equal(seen, error);
});

test("async wrappers can proceed more than once", async () => {
  const name = target("async-wrapper");
  const greet = extensible(name, async () => "hello");

  wrap(name)(async (call, proceed) => `${await proceed()} ${await proceed()}`);

  assert.equal(await greet(), "hello hello");
});

test("commands resolve names and aliases and parse the three invocation forms", async () => {
  const name = `command-${targetNumber++}`;
  const invoke = command(name, "Echo", { aliases: [`alias-${name}`] })(
    async (args) => `got ${args}`,
  );
  assert.equal(typeof invoke, "function");
  assert.equal(findCommand(name).name, name);
  assert.equal(findCommand(`alias-${name}`).name, name);
  assert.equal(await runCommand(`/${name}  one two  `), "got one two");
  assert.equal(await runCommand(`--${name} one`), "got one");
  assert.equal(await runCommand(`alias-${name} two`), "got two");
});

test("later command registration replaces the same name and unknown commands fail", async () => {
  const name = `replace-${targetNumber++}`;
  command(name, "First")(() => "first");
  command(name, "Second")(() => "second");

  assert.equal(findCommand(name).description, "Second");
  assert.equal(await runCommand(name), "second");
  await assert.rejects(runCommand("/no-such-command"), {
    message: "Unknown command: /no-such-command",
  });
});
