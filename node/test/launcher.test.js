import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, cp, lstat, mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("cmd launcher handles help forms and errors from an application path with spaces", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "a0lite launcher "));
  try {
    const app = path.join(directory, "application files");
    const runtime = path.join(directory, "runtime");
    await mkdir(app);
    await mkdir(runtime);
    await cp(fileURLToPath(new URL("../src", import.meta.url)), path.join(app, "src"), { recursive: true });
    await copyFile(fileURLToPath(new URL("../package.json", import.meta.url)), path.join(app, "package.json"));
    await copyFile(fileURLToPath(new URL("../a0litejs.cmd", import.meta.url)), path.join(app, "a0litejs.cmd"));
    await copyFile(process.execPath, path.join(runtime, "node.exe"));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"));
    env.PATH = `${runtime};${process.env.PATH}`;
    env.A0LITE_NODE_HOME = path.join(directory, "isolated data");
    env.A0LITE_HOME = path.join(directory, "python data");
    delete env.A0LITE_NODE_CONFIG;
    const launcher = path.join(app, "a0litejs.cmd");
    const run = (args) => spawnSync(process.env.ComSpec, ["/d", "/s", "/c", `""${launcher}"${args ? ` ${args}` : ""}"`], {
      windowsVerbatimArguments: true,
      encoding: "utf8",
      env,
      cwd: directory,
      windowsHide: true,
    });

    for (const form of ["help", "/help", "--help"]) {
      const result = run(form);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /help\s+Show available commands/);
    }
    const missing = run("");
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /Interactive sessions are not implemented/);
    const unknown = run("unknown");
    assert.notEqual(unknown.status, 0);
    assert.match(unknown.stderr, /Unknown command: unknown/);
    await assert.rejects(lstat(env.A0LITE_NODE_HOME), { code: "ENOENT" });
    await assert.rejects(lstat(env.A0LITE_HOME), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Node versions below 22 produce a warning without blocking help", () => {
  const main = new URL("../src/main.js", import.meta.url).href;
  const script = `
    Object.defineProperty(process.versions, "node", { value: "14.21.3" });
    process.argv = [process.execPath, "main.js", "help"];
    import(${JSON.stringify(main)});
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8", windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Node.js 14\.21\.3 is below 22/);
  assert.match(result.stdout, /help/);
});
