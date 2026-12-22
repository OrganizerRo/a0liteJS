import { cp, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const nodeRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(nodeRoot, "..");
const output = join(nodeRoot, "out", "portable");
const markerName = ".a0litejs-portable";
const markerText = "A0LiteJS portable bundle v1\n";

async function prepareOutput() {
  let created = false;
  try {
    await mkdir(output);
    created = true;
  } catch (error) {
    if (error.code !== "EEXIST") {
      throw error;
    }
  }

  const info = await lstat(output);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`Portable output is not a regular directory: ${output}`);
  }
  if (created) {
    await writeFile(join(output, markerName), markerText, { flag: "wx" });
    return;
  }

  let marker;
  try {
    marker = await readFile(join(output, markerName), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
  if (marker !== markerText) {
    throw new Error(`Refusing to overwrite an unmarked portable output directory: ${output}`);
  }
}

export async function packagePortable() {
  const host = join(nodeRoot, "out", "pty-host.exe");
  if (!(await lstat(host)).isFile()) {
    throw new Error(`The native PTY host is missing: ${host}`);
  }

  await prepareOutput();
  await mkdir(join(output, "src"), { recursive: true });
  await mkdir(join(output, "out"), { recursive: true });
  await cp(join(nodeRoot, "src", "core"), join(output, "src", "core"), { recursive: true });
  await cp(join(nodeRoot, "src", "main.js"), join(output, "src", "main.js"));
  await cp(join(nodeRoot, "a0litejs.cmd"), join(output, "a0litejs.cmd"));
  await cp(join(nodeRoot, "PORTABLE.md"), join(output, "README.md"));
  await cp(join(repositoryRoot, "LICENSE"), join(output, "LICENSE"));
  await cp(host, join(output, "out", "pty-host.exe"));
  await writeFile(
    join(output, "package.json"),
    `${JSON.stringify({ private: true, type: "module" }, null, 2)}\n`,
  );
  return output;
}
