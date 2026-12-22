import { randomUUID } from "node:crypto";
import { ensureApplicationDatabase } from "./application-database.js";
import { extensible } from "./extensions.js";
import { folderScopes, resolvePaths } from "./paths.js";
import { SqliteDatabase } from "./sqlite.js";

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clone(value) {
  const seen = new Set();
  function validate(item) {
    if (item === null || typeof item === "string" || typeof item === "boolean") {
      return;
    }
    if (typeof item === "number") {
      if (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item))) {
        throw new TypeError("Settings numbers must be finite and safe integers.");
      }
      return;
    }
    if (typeof item !== "object" || seen.has(item)) {
      throw new TypeError("Settings must contain only JSON values.");
    }
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) {
      throw new TypeError("Settings objects must be plain objects.");
    }
    seen.add(item);
    for (const key of Reflect.ownKeys(item)) {
      if (typeof key === "symbol") {
        throw new TypeError("Settings must not contain symbol keys.");
      }
      if (Array.isArray(item) && key === "length") {
        continue;
      }
      const property = Object.getOwnPropertyDescriptor(item, key);
      if (!property.enumerable || !Object.prototype.hasOwnProperty.call(property, "value")) {
        throw new TypeError("Settings properties must be enumerable values.");
      }
      validate(property.value);
    }
    if (Array.isArray(item) && (
      Object.keys(item).length !== item.length ||
      Object.keys(item).some((key) => !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= item.length)
    )) {
      throw new TypeError("Settings arrays must not be sparse or have extra properties.");
    }
    seen.delete(item);
  }
  validate(value);
  return JSON.parse(JSON.stringify(value));
}

function merge(base, values) {
  for (const [key, value] of Object.entries(values)) {
    if (Object.prototype.hasOwnProperty.call(base, key) && isObject(base[key]) && isObject(value)) {
      merge(base[key], value);
    } else {
      Object.defineProperty(base, key, {
        value: clone(value), enumerable: true, writable: true, configurable: true,
      });
    }
  }
}

function remove(values, keys) {
  let current = values;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(current) || !Object.prototype.hasOwnProperty.call(current, key)) {
      return;
    }
    current = current[key];
  }
  if (isObject(current)) {
    delete current[keys[keys.length - 1]];
  }
}

function documentFrom(row) {
  let document;
  try {
    document = JSON.parse(row.document);
  } catch (error) {
    throw new Error("The settings record is not valid JSON.", { cause: error });
  }
  if (!isObject(document)) {
    throw new Error("The settings record must be a JSON object.");
  }
  return clone(document);
}

async function read(database, folder) {
  const rows = folder === null
    ? await database.query("SELECT document, revision FROM node_global_settings WHERE id = 1")
    : await database.query(
      "SELECT document, revision FROM node_folder_settings WHERE folder = @folder",
      { "@folder": folder },
    );
  if (rows.length !== 1) {
    throw new Error("The settings record is missing.");
  }
  return { document: documentFrom(rows[0]), revision: rows[0].revision };
}

async function persist(database, folder, edit) {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const { document, revision } = await read(database, folder);
    edit(document);
    const next = randomUUID();
    const parameters = { "@document": JSON.stringify(document), "@next": next, "@revision": revision };
    const sql = folder === null
      ? `UPDATE node_global_settings SET document = @document, revision = @next
         WHERE id = 1 AND revision = @revision`
      : `UPDATE node_folder_settings SET document = @document, revision = @next
         WHERE folder = @folder AND revision = @revision`;
    if (folder !== null) {
      parameters["@folder"] = folder;
    }
    const [, changed] = await database.transaction([
      { sql, parameters },
      { sql: "SELECT changes() AS count" },
    ]);
    if (changed.length === 1 && changed[0].count === 1) {
      return;
    }
  }
  throw new Error("Could not save settings after concurrent changes.");
}

const settingsTables = {
  node_global_settings: `CREATE TABLE node_global_settings (
    id INTEGER PRIMARY KEY,
    document TEXT NOT NULL,
    revision TEXT NOT NULL
  )`,
  node_folder_settings: `CREATE TABLE node_folder_settings (
    folder TEXT PRIMARY KEY,
    document TEXT NOT NULL,
    revision TEXT NOT NULL
  )`,
};

async function settingsSchema(database) {
  const rows = await database.query(
    `SELECT name, sql FROM sqlite_master
     WHERE type = 'table'
       AND name IN ('node_global_settings', 'node_folder_settings',
                    'node_global_settings_rebuild', 'node_folder_settings_rebuild')`,
  );
  return new Map(rows.map((row) => [row.name, row.sql]));
}

function schemaReady(schema) {
  return Object.entries(settingsTables).every(([name]) =>
    schema.has(name) && !/\bjson_valid\s*\(/i.test(schema.get(name)),
  ) && !schema.has("node_global_settings_rebuild") &&
    !schema.has("node_folder_settings_rebuild");
}

async function prepareSettingsSchema(database) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const schema = await settingsSchema(database);
    if (schemaReady(schema)) {
      return;
    }

    const statements = [];
    const rebuildNames = [];
    for (const [name, createTable] of Object.entries(settingsTables)) {
      const definition = schema.get(name);
      if (definition === undefined) {
        statements.push({ sql: createTable });
        continue;
      }
      if (!/\bjson_valid\s*\(/i.test(definition)) {
        continue;
      }

      const temporary = `${name}_rebuild`;
      rebuildNames.push(name);
      statements.push(
        { sql: createTable.replace(name, temporary) },
        { sql: `INSERT INTO ${temporary} SELECT * FROM ${name}` },
        { sql: `DROP TABLE ${name}` },
        { sql: createTable },
        { sql: `INSERT INTO ${name} SELECT * FROM ${temporary}` },
        { sql: `DROP TABLE ${temporary}` },
      );
    }

    if (schema.has("node_global_settings_rebuild") ||
        schema.has("node_folder_settings_rebuild")) {
      throw new Error("Settings migration left an unexpected temporary table.");
    }

    if (rebuildNames.length > 0) {
      const tables = rebuildNames.map((name) => `'${name}'`).join(", ");
      const objects = await database.query(
        `SELECT sql FROM sqlite_master
         WHERE type IN ('index', 'trigger')
           AND tbl_name IN (${tables})
           AND sql IS NOT NULL`,
      );
      statements.push(...objects.map(({ sql }) => ({ sql })));
    }

    try {
      await database.transaction(statements);
    } catch (error) {
      const current = await settingsSchema(database);
      if (schemaReady(current)) {
        return;
      }
      throw error;
    }
  }
  throw new Error("Could not prepare SQLite settings tables after concurrent changes.");
}

class Settings {
  #database;
  #layers;
  #currentFolder;
  #queue = Promise.resolve();

  constructor(database, layers, currentFolder) {
    this.#database = database;
    this.#layers = layers;
    this.#currentFolder = currentFolder;
    this._extras = {};
    this.load = extensible("core.config.load", () => {
      const merged = {};
      for (const layer of this.#layers) {
        merge(merged, layer.document);
      }
      return merged;
    });
    this.save = extensible("core.config.save", async (values, { persist: keep = true } = {}) => {
      if (!isObject(values)) {
        throw new TypeError("Settings must be a JSON object.");
      }
      const changes = clone(values);
      return this.#schedule(async () => {
        const layer = this.#layers[this.#layers.length - 1];
        if (keep) {
          await persist(this.#database, layer.folder, (current) => merge(current, changes));
        }
        merge(layer.document, changes);
      });
    });
    this.forget = extensible("core.config.forget", async (...keys) => {
      if (keys.length === 0 || keys.some((key) => typeof key !== "string")) {
        throw new TypeError("A settings key path is required.");
      }
      return this.#schedule(async () => {
        const layer = this.#layers[this.#layers.length - 1];
        await persist(this.#database, layer.folder, (current) => remove(current, keys));
        remove(layer.document, keys);
      });
    });
    this.createFolderScope = extensible("core.config.createFolderScope", async () => {
      return this.#schedule(async () => {
        if (this.#layers.some((layer) => layer.folder === this.#currentFolder)) {
          return;
        }
        await this.#database.transaction([{
          sql: `INSERT OR IGNORE INTO node_folder_settings (folder, document, revision)
                VALUES (@folder, '{}', @revision)`,
          parameters: { "@folder": this.#currentFolder, "@revision": randomUUID() },
        }]);
        this.#layers.push({ folder: this.#currentFolder, document: {} });
      });
    });
  }

  #schedule(operation) {
    const result = this.#queue.then(operation);
    this.#queue = result.then(() => undefined, () => undefined);
    return result;
  }
}

export const openSettings = extensible("core.config.openSettings", async (
  paths = resolvePaths(), { cwd = process.cwd() } = {},
) => {
  const scopes = await folderScopes(cwd);
  const database = new SqliteDatabase({
    filename: paths.database,
    executable: paths.sqliteExecutable,
  });
  await ensureApplicationDatabase(paths, database);
  await prepareSettingsSchema(database);
  await database.transaction([
    {
      sql: `INSERT OR IGNORE INTO node_global_settings (id, document, revision)
        VALUES (1, '{}', @revision)`,
      parameters: { "@revision": randomUUID() },
    },
  ]);
  const parameters = Object.fromEntries(scopes.map((folder, index) => [`@folder${index}`, folder]));
  const placeholders = Object.keys(parameters).join(", ");
  const rows = await database.query(
    `SELECT NULL AS folder, document FROM node_global_settings WHERE id = 1
     UNION ALL SELECT folder, document FROM node_folder_settings WHERE folder IN (${placeholders})`,
    parameters,
  );
  const global = rows.find((row) => row.folder === null);
  if (!global) {
    throw new Error("The global settings record is missing.");
  }
  const folders = new Map(rows.filter((row) => row.folder !== null).map((row) => [row.folder, row]));
  const layers = [{ folder: null, document: documentFrom(global) }];
  for (const folder of scopes) {
    if (folders.has(folder)) {
      layers.push({ folder, document: documentFrom(folders.get(folder)) });
    }
  }
  return new Settings(database, layers, scopes[scopes.length - 1]);
});
