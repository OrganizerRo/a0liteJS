import { execFile } from "node:child_process";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, parse } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const markerName = ".a0litejs-storage";
const markerText = "A0LiteJS storage v1\n";

export async function grantEveryone(path, directory = false) {
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot) {
    throw new Error("SystemRoot is required to set Windows storage permissions.");
  }
  const icacls = join(systemRoot, "System32", "icacls.exe");
  await execute(icacls, [
    path,
    "/grant:r",
    directory ? "*S-1-1-0:(OI)(CI)F" : "*S-1-1-0:F",
  ], { windowsHide: true });
  if (directory) {
    await execute(icacls, [path, "/inheritance:r"], { windowsHide: true });
  }
}

async function owned(directory) {
  try {
    const marker = join(directory, markerName);
    if (!(await lstat(marker)).isFile()) {
      return false;
    }
    return await readFile(marker, "utf8") === markerText;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

export async function ensureStorageDirectory(directory) {
  if (directory === parse(directory).root) {
    throw new Error("A filesystem root cannot be an A0LiteJS storage directory.");
  }
  await mkdir(dirname(directory), { recursive: true });

  let created = false;
  try {
    await mkdir(directory);
    created = true;
  } catch (error) {
    if (error.code !== "EEXIST") {
      throw error;
    }
  }

  if (!(await lstat(directory)).isDirectory()) {
    throw new Error(`Storage path is not a directory: ${directory}`);
  }

  if (!created) {
    for (let attempt = 0; attempt < 100 && !(await owned(directory)); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!(await owned(directory))) {
      throw new Error(`Refusing to use an unowned storage directory: ${directory}`);
    }
    return false;
  }

  try {
    await grantEveryone(directory, true);
    await writeFile(join(directory, markerName), markerText, { flag: "wx" });
    return true;
  } catch (error) {
    throw new Error(`Could not prepare A0LiteJS storage directory ${directory}: ${error.message}`, {
      cause: error,
    });
  }
}
