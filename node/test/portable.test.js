import assert from "node:assert/strict";
import { access, mkdtemp, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { packagePortable } from "../src/package-portable.js";

async function waitForOutput(state, text) {
  const deadline = Date.now() + 5000;
  while (state.output.split(text).length - 1 < 2) {
    if (state.exit) {
      throw new Error(`Packaged cmd.exe exited before writing ${text}: ${JSON.stringify(state)}`);
    }
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for packaged cmd.exe: ${JSON.stringify(state)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function waitForExit(exited) {
  let timer;
  return Promise.race([
    exited,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Timed out waiting for packaged cmd.exe to exit.")), 5000);
    }),
  ]).finally(() => clearTimeout(timer));
}

test("portable bundle runs from its generated folder", {
  skip: process.platform !== "win32",
  timeout: 15000,
}, async () => {
  const bundle = await packagePortable();
  const temporary = await mkdtemp(path.join(os.tmpdir(), "a0lite portable "));

  try {
    const env = {
      ...process.env,
      PATH: `${path.dirname(process.execPath)};${process.env.PATH ?? ""}`,
    };
    const help = spawnSync(
      process.env.ComSpec,
      ["/d", "/s", "/c", `""${path.join(bundle, "a0litejs.cmd")}" help"`],
      { windowsVerbatimArguments: true, encoding: "utf8", env, windowsHide: true },
    );
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /help\s+Show available commands/);
    await access(path.join(bundle, "out", "pty-host.exe"));
    await assert.rejects(access(path.join(bundle, "out", "sqlite3.exe")), { code: "ENOENT" });
    await assert.rejects(access(path.join(bundle, "node_modules")), { code: "ENOENT" });

    const { spawnShell } = await import(
      pathToFileURL(path.join(bundle, "src", "core", "pty.js")).href
    );
    const shell = spawnShell({ cwd: temporary });
    const state = { output: "", exit: null };
    shell.onData((data) => {
      state.output += data;
    });
    const exited = new Promise((resolve) => {
      shell.onExit((event) => {
        state.exit = event;
        resolve(event);
      });
    });

    try {
      const marker = `A0LITE_PORTABLE_${process.pid}_${Date.now()}`;
      shell.write(`echo ${marker}\r`);
      await waitForOutput(state, marker);
      shell.write("exit\r");
      const event = await waitForExit(exited);
      assert.equal(event.exitCode, 0);
    } finally {
      if (!state.exit) {
        shell.kill();
        await exited;
      }
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
