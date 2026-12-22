import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolvePaths, sqliteExecutablePath } from "../src/core/paths.js";
import { SqliteDatabase } from "../src/core/sqlite.js";

const executable = process.env.A0LITE_TEST_SQLITE ||
  fileURLToPath(new URL("../out/sqlite3.exe", import.meta.url));

async function withDatabase(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "a0lite-node-"));
  const database = new SqliteDatabase({
    filename: path.join(directory, "nested", "state.sqlite3"),
    executable,
  });
  try {
    await run(database, path.join(directory, "nested", "state.sqlite3"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function runNode(args) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, args, {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", rejectPromise);
    child.once("close", (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(new Error(`Worker failed (exit code ${code}): ${stderr}`));
      }
    });
  });
}

test("the default data directory is beside the application, not Python storage", () => {
  const paths = resolvePaths({
    LOCALAPPDATA: "C:\\Users\\Tester\\AppData\\Local",
    A0LITE_HOME: "C:\\Users\\Tester\\PythonData",
    PATH: path.dirname(executable),
  });

  assert.equal(paths.home, path.resolve(fileURLToPath(new URL("../data", import.meta.url))));
  assert.equal(paths.database, path.join(paths.home, "state.sqlite3"));
  assert.deepEqual(paths._extras, {});
  assert.equal(
    sqliteExecutablePath({ PATH: path.dirname(executable) }),
    executable,
  );
});

test("A0LITE_NODE_HOME overrides the data root without using A0LITE_HOME", () => {
  const paths = resolvePaths({
    LOCALAPPDATA: "C:\\Users\\Tester\\AppData\\Local",
    A0LITE_NODE_HOME: "D:\\A0LiteJS",
    A0LITE_HOME: "C:\\Users\\Tester\\PythonData",
    PATH: path.dirname(executable),
  });

  assert.equal(paths.home, path.resolve("D:\\A0LiteJS"));
  assert.equal(paths.database, path.join(paths.home, "state.sqlite3"));
});

test("the Node.js data root must be absolute", () => {
  assert.throws(
    () => resolvePaths({ A0LITE_NODE_HOME: "relative\\data" }),
    /must be an absolute Windows path/,
  );
});

test("SQLite queries safely encode injection-looking text and transaction writes", async () => {
  await withDatabase(async (database) => {
    await database.transaction([
      { sql: "CREATE TABLE records (value TEXT NOT NULL)" },
      {
        sql: "INSERT INTO records (value) VALUES (@value)",
        parameters: { "@value": "first" },
      },
    ]);

    const payload = "x'); DROP TABLE records; --\n.shell echo not-executed";
    await database.transaction([
      {
        sql: "INSERT INTO records (value) VALUES (@value)",
        parameters: { "@value": payload },
      },
    ]);

    assert.deepEqual(await database.query("SELECT value FROM records ORDER BY rowid"), [
      { value: "first" },
      { value: payload },
    ]);
    assert.deepEqual(
      await database.query(
        "SELECT '@value' AS literal, @value AS bound, '-- @value' AS comment_text /* @value */",
        { "@value": payload },
      ),
      [{ literal: "@value", bound: payload, comment_text: "-- @value" }],
    );
  });
});

test("failed SQLite transactions roll back earlier writes", async () => {
  await withDatabase(async (database) => {
    await database.transaction([
      { sql: "CREATE TABLE records (value TEXT NOT NULL)" },
    ]);

    await assert.rejects(
      database.transaction([
        {
          sql: "INSERT INTO records (value) VALUES (@value)",
          parameters: { "@value": "rollback" },
        },
        { sql: "INSERT INTO missing_table (value) VALUES ('failure')" },
      ]),
      /SQLite CLI failed.*no such table/,
    );

    assert.deepEqual(
      await database.query("SELECT COUNT(*) AS count FROM records"),
      [{ count: 0 }],
    );
  });
});

test("result boundaries inside stored text remain data", async () => {
  await withDatabase(async (database) => {
    const value = `__A0LITE_SQLITE_RESULT_${process.pid}_0__`;
    await database.transaction([
      { sql: "CREATE TABLE records (value TEXT NOT NULL)" },
      { sql: "INSERT INTO records VALUES (@value)", parameters: { "@value": value } },
    ]);
    assert.deepEqual(await database.query("SELECT value FROM records"), [{ value }]);
    assert.deepEqual(
      await database.transaction([{ sql: "SELECT value FROM records" }]),
      [[{ value }]],
    );
  });
});

test("typed SQLite results preserve null, numbers, blobs and quoted strings", async () => {
  await withDatabase(async (database) => {
    const text = "quote' comma, semicolon; line\nnext";
    await database.transaction([
      { sql: "CREATE TABLE typed (number INTEGER, real REAL, text TEXT, empty_value, binary BLOB)" },
      {
        sql: "INSERT INTO typed VALUES (@number, @real, @text, NULL, X'ff00')",
        parameters: { "@number": 42, "@real": 1.25, "@text": text },
      },
    ]);

    assert.deepEqual(
      await database.query("SELECT number, real, text, empty_value, binary FROM typed"),
      [{ number: 42, real: 1.25, text, empty_value: null, binary: "ÿ\u0000" }],
    );
    await assert.rejects(
      database.query("SELECT @value AS value", { "@value": "a\0b" }),
      /must not contain NUL/,
    );
    await assert.rejects(
      database.query('SELECT 1 AS "not a simple name"'),
      /must use a simple ASCII identifier/,
    );
  });
});

test("unsafe integer reads fail without losing stored values", async () => {
  await withDatabase(async (database) => {
    const maximum = 9223372036854775807n;
    const minimum = -9223372036854775808n;
    await database.transaction([
      { sql: "CREATE TABLE numbers (value INTEGER NOT NULL)" },
      { sql: "INSERT INTO numbers VALUES (@value)", parameters: { "@value": maximum } },
      { sql: "INSERT INTO numbers VALUES (@value)", parameters: { "@value": minimum } },
    ]);

    await assert.rejects(database.query("SELECT value FROM numbers"), /safe range/);
    assert.deepEqual(
      await database.query("SELECT CAST(value AS TEXT) AS value FROM numbers ORDER BY rowid"),
      [{ value: String(maximum) }, { value: String(minimum) }],
    );
    assert.deepEqual(
      await database.query("SELECT @value AS value", { "@value": Number.MAX_SAFE_INTEGER }),
      [{ value: Number.MAX_SAFE_INTEGER }],
    );
    assert.deepEqual(
      await database.query("SELECT @value AS value", { "@value": Number.MIN_SAFE_INTEGER }),
      [{ value: Number.MIN_SAFE_INTEGER }],
    );
  });
});

test("unsafe transaction results roll back writes before reporting failure", async () => {
  await withDatabase(async (database) => {
    await database.transaction([{ sql: "CREATE TABLE numbers (value INTEGER NOT NULL)" }]);
    await assert.rejects(
      database.transaction([
        { sql: "INSERT INTO numbers VALUES (1)" },
        { sql: "SELECT 9223372036854775807 AS value" },
      ]),
      /safe range/,
    );
    assert.deepEqual(await database.query("SELECT COUNT(*) AS count FROM numbers"), [
      { count: 0 },
    ]);
  });
});

test("SQLite serializes concurrent process writes with its busy timeout", async () => {
  await withDatabase(async (database, filename) => {
    await database.transaction([
      { sql: "CREATE TABLE writes (value INTEGER NOT NULL)" },
    ]);

    const moduleUrl = new URL("../src/core/sqlite.js", import.meta.url).href;
    const worker = `
      import { SqliteDatabase } from ${JSON.stringify(moduleUrl)};
      const db = new SqliteDatabase({ filename: process.argv[1], executable: ${JSON.stringify(executable)} });
      await db.transaction([{
        sql: "INSERT INTO writes (value) VALUES (@value)",
        parameters: { "@value": Number(process.argv[2]) },
      }]);
    `;
    await Promise.all(
      Array.from({ length: 8 }, (_, value) =>
        runNode(["--input-type=module", "-e", worker, filename, String(value)]),
      ),
    );

    assert.deepEqual(
      await database.query("SELECT COUNT(*) AS count FROM writes"),
      [{ count: 8 }],
    );
  });
});
