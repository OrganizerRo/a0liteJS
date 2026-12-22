import { readFileSync, statSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { extensible } from "./extensions.js";

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function bootstrap(env) {
  const explicit = env.A0LITE_NODE_CONFIG;
  const file = explicit ? resolve(explicit) : join(workspace, "a0litejs.config.json");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT" && !explicit) {
      return { file, directories: {} };
    }
    throw new Error(`Cannot read application configuration ${file}: ${error.message}`, {
      cause: error,
    });
  }

  let config;
  try {
    config = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid application configuration ${file}: ${error.message}`, {
      cause: error,
    });
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new TypeError(`Application configuration ${file} must be an object.`);
  }
  for (const name of Object.keys(config)) {
    if (name !== "directories") {
      throw new TypeError(`Unknown application configuration setting ${name} in ${file}.`);
    }
  }
  const directories = Object.prototype.hasOwnProperty.call(config, "directories") ? config.directories : {};
  if (!directories || typeof directories !== "object" || Array.isArray(directories)) {
    throw new TypeError(`directories in ${file} must be an object.`);
  }
  for (const [name, value] of Object.entries(directories)) {
    if (!["data", "sqliteTools"].includes(name)) {
      throw new TypeError(`Unknown directory setting ${name} in ${file}.`);
    }
    if (typeof value !== "string" || !value.trim()) {
      throw new TypeError(`Directory ${name} in ${file} must be a non-empty path.`);
    }
    if (/^[A-Za-z]:(?:$|[^\\/])/.test(value)) {
      throw new TypeError(`Directory ${name} in ${file} cannot be drive-relative.`);
    }
  }
  return { file, directories };
}

function findSqlite(file, directories, env) {
  if (directories.sqliteTools) {
    return join(resolve(dirname(file), directories.sqliteTools), "sqlite3.exe");
  }
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH");
  for (const entry of (pathKey ? env[pathKey] : "").split(";")) {
    const directory = entry.trim().replace(/^"(.*)"$/, "$1");
    if (!isAbsolute(directory)) {
      continue;
    }
    const executable = join(directory, "sqlite3.exe");
    try {
      if (statSync(executable).isFile()) {
        return executable;
      }
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") {
        throw error;
      }
    }
  }
  throw new Error("SQLite CLI not found; configure directories.sqliteTools or add sqlite3.exe to PATH.");
}

export function resolvePaths(env = process.env) {
  const { file, directories } = bootstrap(env);
  const override = env.A0LITE_NODE_HOME;
  const home = typeof override === "string" && override.trim()
    ? override
    : directories.data
      ? resolve(dirname(file), directories.data)
      : join(workspace, "data");

  if (!isAbsolute(home)) {
    throw new Error("The Node.js data root must be an absolute Windows path.");
  }

  const resolvedHome = resolve(home);
  return {
    home: resolvedHome,
    database: join(resolvedHome, "state.sqlite3"),
    sqliteExecutable: findSqlite(file, directories, env),
    _extras: {},
  };
}

export function sqliteExecutablePath(env = process.env) {
  const { file, directories } = bootstrap(env);
  return findSqlite(file, directories, env);
}

export const folderScopes = extensible("core.paths.folderScopes", async (cwd = process.cwd()) => {
  const [folder, application] = await Promise.all([realpath(cwd), realpath(workspace)]);
  if (!(await stat(folder)).isDirectory()) {
    throw new Error(`Settings location is not a directory: ${folder}`);
  }
  const appPrefix = application.endsWith(sep) ? application : `${application}${sep}`;
  const scopes = [];
  for (let current = folder; ; current = dirname(current)) {
    const key = current === application
      ? "app:"
      : current.startsWith(appPrefix)
        ? `app:${current.slice(appPrefix.length)}`
        : `path:${current}`;
    scopes.push(key);
    if (dirname(current) === current) {
      break;
    }
  }
  return scopes.reverse();
});
