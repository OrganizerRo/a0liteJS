import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnShell } from "../src/core/pty.js";

async function waitForOutput(state, text, count = 1) {
  const deadline = Date.now() + 5000;
  while (state.output.split(text).length - 1 < count) {
    if (state.exit) {
      throw new Error(`cmd.exe exited before writing ${text}: ${JSON.stringify(state)}`);
    }
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for ${text}: ${JSON.stringify(state)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function waitForExit(state, exited) {
  let timer;
  return Promise.race([
    exited,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Timed out waiting for cmd.exe to exit.")), 5000);
    }),
  ]).finally(() => clearTimeout(timer));
}

test("cmd.exe runs in the native ConPTY host and supports input, resize, and natural exit", {
  skip: process.platform !== "win32",
  timeout: 10000,
}, async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "a0lite pty "));
  const shell = spawnShell({ cwd });
  const state = { output: "", exit: null };
  const dataListener = shell.onData((data) => {
    state.output += data;
  });
  let exitListener;
  const exited = new Promise((resolve) => {
    exitListener = shell.onExit((event) => {
      state.exit = event;
      resolve(event);
    });
  });

  try {
    const first = `A0LITE_PTY_${process.pid}_FIRST`;
    shell.write(`echo ${first}\r`);
    await waitForOutput(state, first, 2);

    shell.resize(100, 30);
    assert.equal(shell.cols, 100);
    assert.equal(shell.rows, 30);

    const second = `A0LITE_PTY_${process.pid}_SECOND`;
    shell.write(`echo ${second}\r`);
    await waitForOutput(state, second, 2);

    shell.write("exit\r");
    const event = await waitForExit(state, exited);
    assert.equal(event.exitCode, 0);
    assert.equal(event.error, null);
  } finally {
    if (!state.exit) {
      shell.kill();
      await waitForExit(state, exited);
    }
    dataListener.dispose();
    exitListener.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
});

test("native ConPTY kill terminates the shell promptly", {
  skip: process.platform !== "win32",
  timeout: 10000,
}, async () => {
  const shell = spawnShell();
  const state = { exit: null };
  let exitListener;
  const exited = new Promise((resolve) => {
    exitListener = shell.onExit((event) => {
      state.exit = event;
      resolve(event);
    });
  });

  try {
    shell.kill();
    const event = await waitForExit(state, exited);
    assert.equal(typeof event.exitCode, "number");
  } finally {
    if (!state.exit) {
      shell.kill();
      await waitForExit(state, exited);
    }
    exitListener.dispose();
  }
});
