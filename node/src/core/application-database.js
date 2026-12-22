import { execFile } from "node:child_process";
import { lstat, open, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { ensureStorageDirectory, grantEveryone } from "./storage-directory.js";

const applicationId = 0x41304c4a;
const databaseMarker = "A0LiteJS database v1\n";
const execute = promisify(execFile);

async function hasDatabaseMarker(filename) {
  try {
    const info = await lstat(filename);
    return info.isFile() && await readFile(filename, "utf8") === databaseMarker;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function markDatabase(filename, applicationIdRecognized) {
  try {
    await writeFile(filename, databaseMarker, { flag: "wx" });
    return;
  } catch (error) {
    if (error.code !== "EEXIST") {
      throw error;
    }
  }

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await hasDatabaseMarker(filename)) {
      return;
    }
    if (applicationIdRecognized) {
      const info = await lstat(filename);
      if (!info.isFile()) {
        throw new Error(`Database identity path is not a regular file: ${filename}`);
      }
      await writeFile(filename, databaseMarker);
      return;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  throw new Error(`Refusing to use an unrecognized database identity marker: ${filename}`);
}

async function readDatabaseIdentity(filename) {
  const file = await open(filename, "r");
  try {
    const header = Buffer.alloc(100);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const isSqlite = bytesRead >= 16 &&
      header.subarray(0, 16).equals(Buffer.from("SQLite format 3\0"));
    return {
      isSqlite,
      applicationId: bytesRead >= 72 ? header.readUInt32BE(68) : null,
    };
  } finally {
    await file.close();
  }
}

export async function ensureApplicationDatabase(paths, database) {
  if (
    !isAbsolute(paths.home) ||
    resolve(paths.database) !== join(resolve(paths.home), "state.sqlite3")
  ) {
    throw new Error("The application database must be state.sqlite3 inside the data directory.");
  }
  let stdout;
  try {
    ({ stdout } = await execute(paths.sqliteExecutable, ["-version"], {
      timeout: 5000,
      windowsHide: true,
    }));
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(`SQLite CLI not found at ${paths.sqliteExecutable}.`, { cause: error });
    }
    throw new Error(
      `SQLite CLI 3.0.8 or newer is required; version check failed: ${error.message}`,
      { cause: error },
    );
  }
  const version = /^(\d+)\.(\d+)\.(\d+)/.exec(stdout.trim());
  const major = version ? Number(version[1]) : 0;
  const minor = version ? Number(version[2]) : 0;
  const patch = version ? Number(version[3]) : 0;
  if (major < 3 || (major === 3 && minor === 0 && patch < 8)) {
    throw new Error("SQLite CLI 3.0.8 or newer is required.");
  }
  const newDirectory = await ensureStorageDirectory(paths.home);
  const marker = `${paths.database}.a0litejs`;
  let created = false;
  if (newDirectory) {
    try {
      const file = await open(paths.database, "wx");
      await file.close();
      created = true;
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }
    }
  }
  if (created) {
    await markDatabase(marker, false);
    await grantEveryone(paths.home, true);
    await grantEveryone(paths.database);
    await grantEveryone(marker);
    if (minor > 7 || (minor === 7 && patch >= 17)) {
      await database.transaction([{ sql: `PRAGMA application_id = ${applicationId}` }]);
    }
    return;
  }
  let present = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    let info;
    try {
      info = await lstat(paths.database);
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
      continue;
    }
    present = true;
    if (!info.isFile()) {
      throw new Error(`Application database is not a regular file: ${paths.database}`);
    }
    const identity = await readDatabaseIdentity(paths.database);
    const applicationIdRecognized = identity.isSqlite && identity.applicationId === applicationId;
    if (
      identity.isSqlite &&
      (await hasDatabaseMarker(marker) || applicationIdRecognized)
    ) {
      if (applicationIdRecognized && !(await hasDatabaseMarker(marker))) {
        await markDatabase(marker, true);
      }
      await grantEveryone(paths.home, true);
      await grantEveryone(paths.database);
      await grantEveryone(marker);
      return;
    }
    if (identity.isSqlite) {
      throw new Error(`Refusing to modify an unrecognized application database: ${paths.database}`);
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  if (!present) {
    throw new Error(`Application database is missing from app-owned storage: ${paths.database}`);
  }
  throw new Error(`Refusing to modify an unrecognized application database: ${paths.database}`);
}
