import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { copyFile, cp, lstat, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { openSettings } from "../src/core/config.js";
import { before } from "../src/core/extensions.js";
import { resolvePaths, sqliteExecutablePath } from "../src/core/paths.js";
import { SqliteDatabase } from "../src/core/sqlite.js";
import { ensureStorageDirectory } from "../src/core/storage-directory.js";

const execute = promisify(execFile);
const sqlite = process.env.A0LITE_TEST_SQLITE ||
  fileURLToPath(new URL("../out/sqlite3.exe", import.meta.url));

async function withWorkspace(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "a0lite-config-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function pathsFor(directory) {
  const home = path.join(directory, "data");
  return { home, database: path.join(home, "state.sqlite3"), sqliteExecutable: sqlite };
}

function databaseMarker(paths) {
  return `${paths.database}.a0litejs`;
}

async function runNode(script, args, env = process.env) {
  await execute(process.execPath, ["--input-type=module", "-e", script, ...args], {
    env,
    windowsHide: true,
  });
}

async function permissions(file) {
  const script = [
    "$p = $env:A0LITE_TEST_PATH",
    "$acl = if ([IO.Directory]::Exists($p)) { [IO.Directory]::GetAccessControl($p) } else { [IO.File]::GetAccessControl($p) }",
    "$rule = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | Where-Object {",
    "  $_.IdentityReference.Value -eq 'S-1-1-0' -and",
    "  $_.AccessControlType -eq 'Allow' -and",
    "  ($_.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -eq [System.Security.AccessControl.FileSystemRights]::FullControl",
    "} | Select-Object -First 1",
    "if (-not $rule) { exit 1 }",
  ].join("\n");
  await execute(path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), [
    "-NoProfile", "-NonInteractive", "-Command", script,
  ], {
    env: { ...process.env, A0LITE_TEST_PATH: file },
    windowsHide: true,
  });
}

test("bootstrap directories resolve from the config file and honor the home override", async () => {
  await withWorkspace(async (directory) => {
    const config = path.join(directory, "a0litejs.config.json");
    await writeFile(config, JSON.stringify({
      directories: { data: "data", sqliteTools: "tools" },
    }));
    const env = {
      A0LITE_NODE_CONFIG: config,
      LOCALAPPDATA: path.join(directory, "local"),
      A0LITE_HOME: path.join(directory, "python"),
    };
    const resolved = resolvePaths(env);
    assert.equal(resolved.home, path.join(directory, "data"));
    assert.equal(resolved.database, path.join(directory, "data", "state.sqlite3"));
    assert.equal(resolved.sqliteExecutable, path.join(directory, "tools", "sqlite3.exe"));
    assert.equal(sqliteExecutablePath(env), resolved.sqliteExecutable);
    assert.equal(
      resolvePaths({ ...env, A0LITE_NODE_HOME: path.join(directory, "override") }).home,
      path.join(directory, "override"),
    );
  });
});

test("invalid or explicitly missing bootstrap configuration fails clearly", async () => {
  await withWorkspace(async (directory) => {
    const config = path.join(directory, "config.json");
    assert.throws(() => resolvePaths({ A0LITE_NODE_CONFIG: config }), /Cannot read/);
    await writeFile(config, '{"directories":{"data":null}}');
    assert.throws(() => resolvePaths({ A0LITE_NODE_CONFIG: config }), /non-empty path/);
    await writeFile(config, '{"directories":{"typo":"data"}}');
    assert.throws(() => resolvePaths({ A0LITE_NODE_CONFIG: config }), /Unknown directory/);
    await writeFile(config, '{"directories":null}');
    assert.throws(() => resolvePaths({ A0LITE_NODE_CONFIG: config }), /must be an object/);
    await writeFile(config, '{"directories":{"data":"C:relative"}}');
    assert.throws(() => resolvePaths({ A0LITE_NODE_CONFIG: config }), /drive-relative/);
    await writeFile(config, "{");
    assert.throws(() => resolvePaths({ A0LITE_NODE_CONFIG: config }), /Invalid application configuration/);
  });
});

test("SQLite discovery respects configured tools, then absolute PATH entries", async () => {
  await withWorkspace(async (directory) => {
    const tools = path.join(directory, "tools with spaces");
    const config = path.join(directory, "config.json");
    await mkdir(tools);
    await copyFile(sqlite, path.join(tools, "sqlite3.exe"));
    await writeFile(config, JSON.stringify({ directories: { sqliteTools: "missing" } }));
    const env = { A0LITE_NODE_CONFIG: config, Path: `.;"${tools}"` };
    const paths = resolvePaths(env);
    assert.equal(paths.sqliteExecutable, path.join(directory, "missing", "sqlite3.exe"));
    await assert.rejects(openSettings({ ...paths, home: path.join(directory, "data"), database: path.join(directory, "data", "state.sqlite3") }), /SQLite CLI not found at/);
    await assert.rejects(lstat(path.join(directory, "data")), { code: "ENOENT" });

    await writeFile(config, "{}");
    assert.equal(sqliteExecutablePath(env), path.join(tools, "sqlite3.exe"));
    assert.throws(() => sqliteExecutablePath({ A0LITE_NODE_CONFIG: config, PATH: ";.;relative" }), /SQLite CLI not found/);
  });
});

test("SQLite discovery does not fall back when the first PATH executable is unsupported", async () => {
  await withWorkspace(async (directory) => {
    const first = path.join(directory, "first");
    const second = path.join(directory, "second");
    const config = path.join(directory, "config.json");
    await mkdir(first);
    await mkdir(second);
    await copyFile(process.execPath, path.join(first, "sqlite3.exe"));
    await copyFile(sqlite, path.join(second, "sqlite3.exe"));
    await writeFile(config, "{}");
    const paths = resolvePaths({
      A0LITE_NODE_CONFIG: config,
      A0LITE_NODE_HOME: path.join(directory, "data"),
      PATH: `${first};${second}`,
    });
    assert.equal(paths.sqliteExecutable, path.join(first, "sqlite3.exe"));
    await assert.rejects(openSettings(paths), /SQLite CLI 3.0.8 or newer/);
    await assert.rejects(lstat(paths.home), { code: "ENOENT" });
  });
});

test("global settings retain snapshots and merge concurrent edits on disk", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    const first = await openSettings(paths);
    const second = await openSettings(paths);
    await first.save({ nested: { first: 1 }, list: [1], empty: null });
    assert.deepEqual(second.load(), {});
    await second.save({ nested: { second: 2 } });
    assert.deepEqual(second.load(), { nested: { second: 2 } });
    await first.save({ transient: true }, { persist: false });
    await first.save({ nested: { third: 3 } });
    const result = await openSettings(paths);
    assert.deepEqual(result.load(), {
      nested: { first: 1, second: 2, third: 3 },
      list: [1],
      empty: null,
    });
    const copy = result.load();
    copy.nested.first = 9;
    assert.equal(result.load().nested.first, 1);
    await first.forget("nested", "first");
    assert.deepEqual((await openSettings(paths)).load().nested, { second: 2, third: 3 });
    assert.equal(first.load().transient, true);
  });
});

test("global settings reject non-JSON values without changing the snapshot", async () => {
  await withWorkspace(async (directory) => {
    const settings = await openSettings(pathsFor(directory));
    await assert.rejects(settings.save({ invalid: NaN }), /finite/);
    await assert.rejects(settings.save({ invalid: undefined }), /JSON values/);
    await assert.rejects(settings.save({ invalid: 9007199254740992 }), /safe integers/);
    const sparse = Array(1);
    sparse.extra = "not an item";
    await assert.rejects(settings.save({ invalid: sparse }), /sparse/);
    assert.deepEqual(settings.load(), {});
  });
});

test("settings accept dangerous-looking JSON keys without modifying prototypes", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    const settings = await openSettings(paths);
    const values = JSON.parse('{"__proto__":{"unsafe":true},"nested":{"constructor":1}}');
    await settings.save(values);
    assert.deepEqual((await openSettings(paths)).load(), values);
    assert.equal({}.unsafe, undefined);
  });
});

test("settings save is extensible and failed persistence leaves the snapshot unchanged", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    const settings = await openSettings(paths);
    before("core.config.save")((call) => {
      if (call.args[0].hookTest === true) {
        call.args[0].extended = true;
      }
    });
    await settings.save({ hookTest: true });
    assert.deepEqual(settings.load(), { hookTest: true, extended: true });

    const database = new SqliteDatabase({ filename: paths.database, executable: sqlite });
    await database.transaction([{
      sql: `CREATE TRIGGER deny_settings_update BEFORE UPDATE ON node_global_settings
        BEGIN SELECT RAISE(ABORT, 'settings denied'); END`,
    }]);
    await assert.rejects(settings.save({ failed: true }), /settings denied/);
    assert.deepEqual(settings.load(), { hookTest: true, extended: true });
  });
});

test("SQLite ignores user startup scripts", async () => {
  await withWorkspace(async (directory) => {
    await writeFile(path.join(directory, ".sqliterc"), ".print USER_SQLITE_INIT\n");
    const moduleUrl = new URL("../src/core/sqlite.js", import.meta.url).href;
    const script = `
      import assert from "node:assert/strict";
      import { SqliteDatabase } from ${JSON.stringify(moduleUrl)};
      const database = new SqliteDatabase({ filename: process.argv[1], executable: process.argv[2] });
      assert.deepEqual(await database.query("SELECT 1 AS value"), [{ value: 1 }]);
    `;
    await runNode(script, [path.join(directory, "test.sqlite3"), sqlite], {
      ...process.env, HOME: directory, USERPROFILE: directory,
    });
  });
});

test("the default SQLite adapter and global settings share an identified database", async () => {
  await withWorkspace(async (directory) => {
    const config = path.join(directory, "a0litejs.config.json");
    const home = path.join(directory, "data");
    await writeFile(config, JSON.stringify({
      directories: { data: "data", sqliteTools: path.dirname(sqlite) },
    }));
    const sqliteUrl = new URL("../src/core/sqlite.js", import.meta.url).href;
    const configUrl = new URL("../src/core/config.js", import.meta.url).href;
    const script = `
      import assert from "node:assert/strict";
      import { SqliteDatabase } from ${JSON.stringify(sqliteUrl)};
      import { openSettings } from ${JSON.stringify(configUrl)};
      const database = new SqliteDatabase();
      await database.transaction([{ sql: "CREATE TABLE example (value TEXT)" }]);
      const settings = await openSettings();
      await settings.save({ enabled: true });
      assert.deepEqual(settings.load(), { enabled: true });
      assert.deepEqual(await database.query("SELECT name FROM sqlite_master WHERE name = 'example'"), [{ name: "example" }]);
    `;
    await runNode(script, [], { ...process.env, A0LITE_NODE_CONFIG: config, A0LITE_NODE_HOME: home });
  });
});

test("independent processes do not lose concurrent global settings updates", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    const moduleUrl = new URL("../src/core/config.js", import.meta.url).href;
    const script = `
      import { openSettings } from ${JSON.stringify(moduleUrl)};
      const settings = await openSettings(JSON.parse(process.argv[1]));
      await settings.save({ workers: { [process.argv[2]]: Number(process.argv[2]) } });
    `;
    await Promise.all(Array.from({ length: 6 }, (_, index) =>
      runNode(script, [JSON.stringify(paths), String(index)]),
    ));
    assert.deepEqual((await openSettings(paths)).load(), {
      workers: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 },
    });
  });
});

test("folder scopes merge closest-first and saves target the nearest scope", async () => {
  await withWorkspace(async (directory) => {
    const project = path.join(directory, "project");
    const child = path.join(project, "child");
    await mkdir(child, { recursive: true });
    const paths = pathsFor(directory);
    const global = await openSettings(paths, { cwd: directory });
    await global.save({ name: "global", nested: { shared: 1, choice: "global" } });

    const parent = await openSettings(paths, { cwd: project });
    await parent.createFolderScope();
    await parent.save({ name: "parent", nested: { choice: "parent" } });
    const local = await openSettings(paths, { cwd: child });
    assert.deepEqual(local.load(), { name: "parent", nested: { shared: 1, choice: "parent" } });
    await local.save({ nested: { parentEdit: true } });
    assert.equal((await openSettings(paths, { cwd: project })).load().nested.parentEdit, true);
    assert.deepEqual(global.load(), { name: "global", nested: { shared: 1, choice: "global" } });

    await local.createFolderScope();
    await local.save({ name: "child", nested: { choice: "child" } });
    assert.equal(local.load().nested.choice, "child");
    await local.forget("nested", "choice");
    assert.equal(local.load().nested.choice, "parent");
    assert.equal((await openSettings(paths, { cwd: child })).load().name, "child");
    assert.equal((await openSettings(paths, { cwd: project })).load().name, "parent");
  });
});

test("folder scope snapshots remain isolated during concurrent process edits", async () => {
  await withWorkspace(async (directory) => {
    const project = path.join(directory, "project");
    await mkdir(project);
    const paths = pathsFor(directory);
    const snapshot = await openSettings(paths, { cwd: project });
    await snapshot.createFolderScope();
    const moduleUrl = new URL("../src/core/config.js", import.meta.url).href;
    const script = `
      import { openSettings } from ${JSON.stringify(moduleUrl)};
      const settings = await openSettings(JSON.parse(process.argv[1]), { cwd: process.argv[2] });
      await settings.save({ workers: { [process.argv[3]]: Number(process.argv[3]) } });
    `;
    await Promise.all(Array.from({ length: 4 }, (_, index) =>
      runNode(script, [JSON.stringify(paths), project, String(index)]),
    ));
    assert.deepEqual(snapshot.load(), {});
    assert.deepEqual((await openSettings(paths, { cwd: project })).load(), {
      workers: { 0: 0, 1: 1, 2: 2, 3: 3 },
    });
  });
});

test("creating a scope does not reload another process's settings", async () => {
  await withWorkspace(async (directory) => {
    const project = path.join(directory, "project");
    await mkdir(project);
    const paths = pathsFor(directory);
    const first = await openSettings(paths, { cwd: project });
    const second = await openSettings(paths, { cwd: project });
    await first.createFolderScope();
    await first.save({ first: true });
    await second.createFolderScope();
    assert.deepEqual(second.load(), {});
    await second.save({ second: true });
    assert.deepEqual(second.load(), { second: true });
    assert.deepEqual((await openSettings(paths, { cwd: project })).load(), {
      first: true,
      second: true,
    });
  });
});

test("folder identity uses the real directory and rejects missing locations", async () => {
  await withWorkspace(async (directory) => {
    const project = path.join(directory, "ProjectName");
    const paths = pathsFor(directory);
    await assert.rejects(openSettings(paths, { cwd: project }), { code: "ENOENT" });
    await assert.rejects(lstat(paths.home), { code: "ENOENT" });
    await mkdir(project);
    const settings = await openSettings(paths, { cwd: project });
    await settings.createFolderScope();
    await settings.save({ matched: true });
    assert.deepEqual((await openSettings(paths, { cwd: project.toUpperCase() })).load(), {
      matched: true,
    });
  });
});

test("app-relative folder settings survive copying the application and its data", async () => {
  await withWorkspace(async (directory) => {
    const original = path.join(directory, "original");
    const relocated = path.join(directory, "relocated");
    const project = path.join(original, "projects", "client");
    const external = path.join(directory, "external");
    const movedExternal = path.join(directory, "moved-external");
    const legacy = path.join(directory, "local-app-data", "A0LiteJS");
    await mkdir(project, { recursive: true });
    await mkdir(external);
    await mkdir(movedExternal);
    await mkdir(legacy, { recursive: true });
    await writeFile(path.join(legacy, "state.sqlite3"), "legacy data");
    await cp(fileURLToPath(new URL("../src", import.meta.url)), path.join(original, "src"), {
      recursive: true,
    });
    await writeFile(path.join(original, "package.json"), '{"type":"module"}');
    await writeFile(path.join(original, "a0litejs.config.json"), JSON.stringify({
      directories: { sqliteTools: path.dirname(sqlite) },
    }));
    const env = { ...process.env };
    delete env.A0LITE_NODE_HOME;
    delete env.A0LITE_NODE_CONFIG;
    env.LOCALAPPDATA = path.dirname(legacy);

    const configUrl = (root) => pathToFileURL(path.join(root, "src", "core", "config.js")).href;
    await runNode(`
      import { openSettings } from ${JSON.stringify(configUrl(original))};
      const settings = await openSettings(undefined, { cwd: process.argv[1] });
      await settings.createFolderScope();
      await settings.save({ project: { name: "portable" } });
      const external = await openSettings(undefined, { cwd: process.argv[2] });
      await external.createFolderScope();
      await external.save({ outside: true });
    `, [project, external], env);
    await cp(original, relocated, { recursive: true });

    const home = path.join(relocated, "data");
    const database = path.join(home, "state.sqlite3");
    const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const sid = (await execute(shell, [
      "-NoProfile", "-NonInteractive", "-Command",
      "[Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
    ])).stdout.trim();
    const icacls = path.join(process.env.SystemRoot, "System32", "icacls.exe");
    for (const [file, access] of [[home, "(OI)(CI)F"], [database, "F"]]) {
      await execute(icacls, [file, "/grant:r", `*${sid}:${access}`]);
      await execute(icacls, [file, "/inheritance:r"]);
      await execute(icacls, [file, "/remove:g", "*S-1-1-0"]);
      await assert.rejects(permissions(file));
    }

    const relocatedProject = path.join(relocated, "projects", "client");
    await runNode(`
      import assert from "node:assert/strict";
      import { openSettings } from ${JSON.stringify(configUrl(relocated))};
      const settings = await openSettings(undefined, { cwd: process.argv[1] });
      assert.deepEqual(settings.load(), { project: { name: "portable" } });
      await settings.save({ project: { moved: true } });
      assert.deepEqual((await openSettings(undefined, { cwd: process.argv[2] })).load(), { outside: true });
      assert.deepEqual((await openSettings(undefined, { cwd: process.argv[3] })).load(), {});
    `, [relocatedProject, external, movedExternal], env);
    await permissions(home);
    await permissions(database);

    await runNode(`
      import assert from "node:assert/strict";
      import { openSettings } from ${JSON.stringify(configUrl(original))};
      const settings = await openSettings(undefined, { cwd: process.argv[1] });
      assert.deepEqual(settings.load(), { project: { name: "portable" } });
    `, [project], env);
    assert.equal(await readFile(path.join(legacy, "state.sqlite3"), "utf8"), "legacy data");
  });
});

test("app-owned SQLite files and journal inherit Everyone full control", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    const settings = await openSettings(paths);
    await settings.save({ example: "value" });
    await permissions(paths.home);
    await permissions(paths.database);
    await permissions(databaseMarker(paths));
    await permissions(path.join(paths.home, ".a0litejs-storage"));

    const child = spawn(sqlite, ["-batch", paths.database], { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const exited = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => code === 0 ? resolve() : reject(new Error(stderr)));
    });
    try {
      await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", () => reject(new Error(`SQLite exited before the journal was ready: ${stderr}`)));
        child.stdout.on("data", (chunk) => {
          stdout += chunk;
          if (stdout.includes("__JOURNAL_READY__")) {
            resolve();
          }
        });
        child.stdin.write([
          ".bail on",
          "BEGIN IMMEDIATE;",
          "UPDATE node_global_settings SET document = '{\"example\":\"changed\"}' WHERE id = 1;",
          ".print __JOURNAL_READY__",
          "",
        ].join("\n"));
      });
      await permissions(`${paths.database}-journal`);
    } finally {
      child.stdin.end("ROLLBACK;\n");
      await exited;
    }
  });
});

test("an existing unowned data directory is not modified", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    await mkdir(paths.home);
    const file = path.join(paths.home, "state.sqlite3");
    await writeFile(file, "unrelated");
    const icacls = path.join(process.env.SystemRoot, "System32", "icacls.exe");
    const before = (await execute(icacls, [paths.home])).stdout;
    await assert.rejects(openSettings(paths), /unowned storage directory/);
    assert.equal(await readFile(file, "utf8"), "unrelated");
    assert.equal((await execute(icacls, [paths.home])).stdout, before);
  });
});

test("an unrecognized database in app-owned storage is not modified", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    await ensureStorageDirectory(paths.home);
    await writeFile(paths.database, "unrelated database");
    await assert.rejects(openSettings(paths), /unrecognized application database/);
    assert.equal(await readFile(paths.database, "utf8"), "unrelated database");
    await assert.rejects(lstat(databaseMarker(paths)), { code: "ENOENT" });
  });
});

test("a valid unmarked SQLite database is rejected without opening or changing it", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    await ensureStorageDirectory(paths.home);
    const database = new SqliteDatabase({ filename: paths.database, executable: sqlite });
    await database.transaction([{ sql: "CREATE TABLE unrelated (value TEXT)" }]);
    const original = await readFile(paths.database);

    await assert.rejects(openSettings(paths), /unrecognized application database/);
    assert.deepEqual(await readFile(paths.database), original);
    await assert.rejects(lstat(databaseMarker(paths)), { code: "ENOENT" });
  });
});

test("a database sidecar identifies SQLite 3.0-era storage without application_id", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    await ensureStorageDirectory(paths.home);
    const database = new SqliteDatabase({ filename: paths.database, executable: sqlite });
    await database.transaction([
      { sql: "CREATE TABLE unrelated (value TEXT)" },
      { sql: "INSERT INTO unrelated VALUES ('preserved')" },
    ]);
    await writeFile(databaseMarker(paths), "A0LiteJS database v1\n");

    const settings = await openSettings(paths);
    assert.deepEqual(settings.load(), {});
    assert.deepEqual(await database.query("SELECT value FROM unrelated"), [{ value: "preserved" }]);
  });
});

test("settings tables migrate without JSON1 checks and preserve data and schema objects", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    await ensureStorageDirectory(paths.home);
    const database = new SqliteDatabase({ filename: paths.database, executable: sqlite });
    await database.transaction([
      { sql: "PRAGMA application_id = 1093684298" },
      {
        sql: `CREATE TABLE node_global_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          document TEXT NOT NULL CHECK (json_valid(document)),
          revision TEXT NOT NULL
        )`,
      },
      {
        sql: `CREATE TABLE node_folder_settings (
          folder TEXT PRIMARY KEY,
          document TEXT NOT NULL CHECK (json_valid(document)),
          revision TEXT NOT NULL
        )`,
      },
      {
        sql: "INSERT INTO node_global_settings VALUES (1, @document, 'global-revision')",
        parameters: { "@document": JSON.stringify({ global: true }) },
      },
      {
        sql: "INSERT INTO node_folder_settings VALUES (@folder, @document, 'folder-revision')",
        parameters: {
          "@folder": "path:",
          "@document": JSON.stringify({ folder: true }),
        },
      },
      { sql: "CREATE INDEX settings_revision_index ON node_global_settings (revision)" },
      {
        sql: `CREATE TRIGGER settings_migration_trigger BEFORE UPDATE ON node_global_settings
              BEGIN SELECT 1; END`,
      },
    ]);

    const settings = await openSettings(paths);
    assert.deepEqual(settings.load(), { global: true });
    await settings.save({ changed: true });
    const schema = await database.query(
      "SELECT name, sql FROM sqlite_master WHERE name IN ('node_global_settings', 'node_folder_settings', 'settings_revision_index', 'settings_migration_trigger')",
    );
    assert.equal(schema.length, 4);
    assert.equal(schema.find((row) => row.name === "node_global_settings").sql.includes("json_valid"), false);
    assert.deepEqual(await database.query("SELECT document FROM node_folder_settings"), [
      { document: JSON.stringify({ folder: true }) },
    ]);
    assert.ok(await lstat(databaseMarker(paths)));
  });
});

test("a missing database in existing app-owned storage is not recreated", async () => {
  await withWorkspace(async (directory) => {
    const paths = pathsFor(directory);
    await ensureStorageDirectory(paths.home);
    await assert.rejects(openSettings(paths), /database is missing/);
    await assert.rejects(lstat(paths.database), { code: "ENOENT" });
  });
});

test("a missing SQLite CLI does not create an app storage directory", async () => {
  await withWorkspace(async (directory) => {
    const paths = { ...pathsFor(directory), sqliteExecutable: path.join(directory, "missing.exe") };
    await assert.rejects(openSettings(paths), /SQLite CLI not found at/);
    await assert.rejects(lstat(paths.home), { code: "ENOENT" });
  });
});

test("an unsupported executable does not create an app storage directory", async () => {
  await withWorkspace(async (directory) => {
    const paths = { ...pathsFor(directory), sqliteExecutable: process.execPath };
    await assert.rejects(openSettings(paths), /SQLite CLI 3.0.8 or newer/);
    await assert.rejects(lstat(paths.home), { code: "ENOENT" });
  });
});
