import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { ensureApplicationDatabase } from "./application-database.js";
import { resolvePaths, sqliteExecutablePath } from "./paths.js";

const busyTimeout = 5000;

function parameterExpression(value) {
  if (value === null) {
    return "NULL";
  }
  if (typeof value === "string") {
    if (value.includes("\0")) {
      throw new TypeError("SQLite text parameters must not contain NUL characters.");
    }
    const hex = Buffer.from(value, "utf8").toString("hex");
    return `CAST(X'${hex}' AS TEXT)`;
  }
  if (typeof value === "boolean") {
    return value ? "1" : "0";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
      throw new TypeError("SQLite number parameters must be finite and safe integers.");
    }
    return String(value);
  }
  if (typeof value === "bigint") {
    if (value < -9223372036854775808n || value > 9223372036854775807n) {
      throw new TypeError("SQLite integer parameters must fit a signed 64-bit integer.");
    }
    return String(value);
  }
  throw new TypeError(`Unsupported SQLite parameter type: ${typeof value}`);
}

function bindParameters(sql, parameters) {
  const values = new Map(
    Object.entries(parameters).map(([name, value]) => {
      if (!/^@[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        throw new TypeError(`Invalid SQLite parameter name: ${name}`);
      }
      return [name, parameterExpression(value)];
    }),
  );
  const used = new Set();
  let bound = "";
  let quote = null;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < sql.length; ) {
    const character = sql[index];
    const next = sql[index + 1];

    if (lineComment) {
      bound += character;
      lineComment = character !== "\n" && character !== "\r";
      index += 1;
    } else if (blockComment) {
      bound += character;
      if (character === "*" && next === "/") {
        bound += next;
        blockComment = false;
        index += 2;
      } else {
        index += 1;
      }
    } else if (quote !== null) {
      bound += character;
      if (character === quote && next === quote) {
        bound += next;
        index += 2;
      } else {
        if (character === quote) {
          quote = null;
        }
        index += 1;
      }
    } else if (character === "-" && next === "-") {
      bound += "--";
      lineComment = true;
      index += 2;
    } else if (character === "/" && next === "*") {
      bound += "/*";
      blockComment = true;
      index += 2;
    } else if (character === "'" || character === '"' || character === "`") {
      quote = character;
      bound += character;
      index += 1;
    } else if (character === "[") {
      quote = "]";
      bound += character;
      index += 1;
    } else if (
      character === "@" &&
      /[A-Za-z_]/.test(next ?? "")
    ) {
      let end = index + 2;
      while (/[A-Za-z0-9_]/.test(sql[end] ?? "")) {
        end += 1;
      }
      const name = sql.slice(index, end);
      if (!values.has(name)) {
        throw new TypeError(`Missing SQLite parameter: ${name}`);
      }
      bound += values.get(name);
      used.add(name);
      index = end;
    } else {
      bound += character;
      index += 1;
    }
  }

  for (const name of values.keys()) {
    if (!used.has(name)) {
      throw new TypeError(`Unused SQLite parameter: ${name}`);
    }
  }
  return bound;
}

function normalizeStatement(statement) {
  if (!statement || typeof statement.sql !== "string" || !statement.sql.trim()) {
    throw new TypeError("Each SQLite statement must have non-empty SQL.");
  }
  const sql = statement.sql.trim().replace(/;+\s*$/, "");
  if (sql.includes("\0")) {
    throw new TypeError("SQLite SQL statements must not contain NUL characters.");
  }
  if (sql.split(/\r?\n/).some((line) => /^\s*\./.test(line))) {
    throw new TypeError("SQLite CLI dot-commands are not allowed in SQL statements.");
  }

  const parameters = statement.parameters ?? {};
  if (
    typeof parameters !== "object" ||
    Array.isArray(parameters) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(parameters))
  ) {
    throw new TypeError("SQLite parameters must be a plain object.");
  }

  const query = bindParameters(sql, parameters);
  const command = query.replace(
    /^(?:\s|--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)*/,
    "",
  );
  return { sql: query, returnsRows: /^\s*(?:SELECT|WITH)\b/i.test(command) };
}

function buildScript(statements, transactional) {
  const completionMarker = `__A0LITE_SQLITE_${randomBytes(16).toString("hex")}__`;
  const lines = [`.timeout ${busyTimeout}`, ".headers off", ".mode insert a0lite_result"];
  const sql = transactional ? ["BEGIN IMMEDIATE"] : [];
  const resultPlan = [];
  for (const [index, statement] of statements.entries()) {
    if (statement.returnsRows) {
      const table = `__a0lite_result_${process.pid}_${index}`;
      const metadataMarker = `__A0LITE_SQLITE_METADATA_${randomBytes(16).toString("hex")}__`;
      const rowsMarker = `__A0LITE_SQLITE_ROWS_${randomBytes(16).toString("hex")}__`;
      sql.push(
        `CREATE TEMP TABLE ${table} AS ${statement.sql}`,
        `PRAGMA table_info(${table})`,
        `SELECT ${parameterExpression(metadataMarker)}`,
        `SELECT * FROM ${table}`,
        `SELECT ${parameterExpression(rowsMarker)}`,
        `DROP TABLE ${table}`,
      );
      resultPlan.push({ metadataMarker, rowsMarker });
    } else {
      sql.push(statement.sql);
      resultPlan.push(null);
    }
  }

  sql.push(`SELECT ${parameterExpression(completionMarker)}`);
  lines.push(`${sql.join("; ")};`);
  return {
    script: `${lines.join("\n")}\n`,
    completionMarker,
    resultPlan,
  };
}

function splitStatements(text) {
  const statements = [];
  let start = 0;
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quote !== null) {
      if (character === quote && text[index + 1] === quote) {
        index += 1;
      } else if (character === quote) {
        quote = null;
      }
    } else if (character === "'" || character === '"' || character === "`") {
      quote = character;
    } else if (character === "[" ) {
      quote = "]";
    } else if (character === ";") {
      const statement = text.slice(start, index).trim();
      if (statement) {
        statements.push(statement);
      }
      start = index + 1;
    }
  }
  if (text.slice(start).trim()) {
    throw new Error("SQLite CLI output contained an incomplete result.");
  }
  return statements;
}

function splitValues(text) {
  const values = [];
  let start = 0;
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quote !== null) {
      if (character === quote && text[index + 1] === quote) {
        index += 1;
      } else if (character === quote) {
        quote = null;
      }
    } else if (character === "'") {
      quote = character;
    } else if (character === ",") {
      values.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  values.push(text.slice(start).trim());
  return values;
}

function parseColumn(text) {
  const value = text.trim();
  const quoted = /^"((?:[^"]|"")*)"$/.exec(value);
  const column = quoted ? quoted[1].replace(/""/g, '"') : value;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(column)) {
    throw new Error(`SQLite result column ${JSON.stringify(column)} must use a simple ASCII identifier.`);
  }
  return column;
}

function parseValue(text) {
  if (/^NULL$/i.test(text)) {
    return null;
  }
  const string = /^'([\s\S]*)'$/.exec(text);
  if (string) {
    return string[1].replace(/''/g, "'");
  }
  const escapedString = /^unistr\('([\s\S]*)'\)$/i.exec(text);
  if (escapedString) {
    return escapedString[1].replace(/''/g, "'").replace(
      /\\(\\|'|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8})/g,
      (_escape, code) => {
        if (code === "\\") {
          return "\\";
        }
        if (code === "'") {
          return "'";
        }
        return String.fromCodePoint(Number.parseInt(code.slice(1), 16));
      },
    );
  }
  const blob = /^[xX]'([0-9A-Fa-f]*)'$/.exec(text);
  if (blob) {
    if (blob[1].length % 2 !== 0) {
      throw new Error("SQLite CLI returned an invalid blob value.");
    }
    return Buffer.from(blob[1], "hex").toString("latin1");
  }
  if (/^[+-]?Inf$/i.test(text)) {
    return text.startsWith("-") ? -Infinity : Infinity;
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) {
    throw new Error("SQLite CLI returned an unsupported result value.");
  }
  const value = Number(text);
  if (!Number.isFinite(value)) {
    return value;
  }
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    throw new RangeError("SQLite integer exceeds JavaScript's safe range; cast it to text.");
  }
  return value;
}

function parseInsertResults(text) {
  const rows = [];
  for (const statement of splitStatements(text)) {
    const match = /^INSERT INTO "?a0lite_result"?(?:\(([^)]*)\))? VALUES\(([\s\S]*)\)$/i.exec(statement);
    if (!match) {
      throw new Error("SQLite CLI returned an unexpected result statement.");
    }
    const values = splitValues(match[2]).map(parseValue);
    if (match[1] === undefined) {
      rows.push(values);
      continue;
    }
    const columns = splitValues(match[1]).map(parseColumn);
    if (columns.length !== values.length || new Set(columns).size !== columns.length) {
      throw new Error("SQLite CLI returned mismatched or duplicate result columns.");
    }
    rows.push(Object.fromEntries(columns.map((column, index) => [column, values[index]])));
  }
  return rows;
}

function takeMarkedRows(rows, marker, offset) {
  const selected = [];
  let index = offset;
  while (index < rows.length) {
    const row = rows[index];
    if (row.length === 1 && row[0] === marker) {
      return { rows: selected, next: index + 1 };
    }
    selected.push(row);
    index += 1;
  }
  throw new Error("SQLite CLI output was missing a result boundary.");
}

function parseResults(stdout, resultPlan, completionMarker) {
  const rows = parseInsertResults(stdout);
  const results = [];
  let offset = 0;

  for (const plan of resultPlan) {
    if (!plan) {
      results.push([]);
      continue;
    }
    const metadata = takeMarkedRows(rows, plan.metadataMarker, offset);
    offset = metadata.next;
    const columns = metadata.rows.map((row) => {
      if (!Array.isArray(row) || row.length !== 6 || typeof row[1] !== "string") {
        throw new Error("SQLite CLI returned invalid result column metadata.");
      }
      return parseColumn(row[1]);
    });
    if (columns.length === 0 || new Set(columns).size !== columns.length) {
      throw new Error("SQLite CLI returned missing or duplicate result columns.");
    }
    const data = takeMarkedRows(rows, plan.rowsMarker, offset);
    offset = data.next;
    results.push(data.rows.map((row) => {
      if (!Array.isArray(row) || row.length !== columns.length) {
        throw new Error("SQLite CLI returned mismatched result metadata.");
      }
      return Object.fromEntries(columns.map((column, index) => [column, row[index]]));
    }));
  }

  if (
    rows.length !== offset + 1 ||
    rows[offset].length !== 1 ||
    rows[offset][0] !== completionMarker
  ) {
    throw new Error("SQLite CLI output was missing its completion marker.");
  }
  return results;
}

export class SqliteDatabase {
  #filename;
  #executable;
  #paths;

  constructor({ filename, executable } = {}) {
    this.#paths = filename === undefined ? resolvePaths() : null;
    if (this.#paths) {
      filename = this.#paths.database;
    }
    executable = executable ?? this.#paths?.sqliteExecutable ?? sqliteExecutablePath();
    if (typeof filename !== "string" || !filename.trim()) {
      throw new TypeError("A SQLite database filename is required.");
    }
    if (typeof executable !== "string" || !executable.trim()) {
      throw new TypeError("A SQLite CLI executable path is required.");
    }
    this.#filename = resolve(filename);
    this.#executable = resolve(executable);
    this._extras = {};
  }

  async query(sql, parameters = {}) {
    const [rows] = await this.#run([{ sql, parameters }], false);
    return rows;
  }

  async transaction(statements) {
    if (!Array.isArray(statements) || statements.length === 0) {
      throw new TypeError("A SQLite transaction requires at least one statement.");
    }
    return this.#run(statements.map(normalizeStatement), true);
  }

  async #run(rawStatements, transactional) {
    const statements = transactional
      ? rawStatements
      : rawStatements.map(normalizeStatement);
    const { script, completionMarker, resultPlan } = buildScript(statements, transactional);
    if (this.#paths) {
      await ensureApplicationDatabase(
        { ...this.#paths, sqliteExecutable: this.#executable },
        new SqliteDatabase({ filename: this.#filename, executable: this.#executable }),
      );
    } else {
      await mkdir(dirname(this.#filename), { recursive: true });
    }

    return new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(
        this.#executable,
        ["-init", "NUL", "-noheader", this.#filename],
        { windowsHide: true },
      );
      let stdout = "";
      let stderr = "";
      let inputError;
      let resultError;
      let results;
      let finishing = false;

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
        const completionStatement =
          `INSERT INTO a0lite_result VALUES('${completionMarker}');`;
        if (
          transactional && !finishing &&
          (stdout.endsWith(`${completionStatement}\n`) ||
            stdout.endsWith(`${completionStatement}\r\n`))
        ) {
          finishing = true;
          try {
            results = parseResults(stdout, resultPlan, completionMarker);
            child.stdin.end("COMMIT;\n");
          } catch (error) {
            resultError = error;
            child.stdin.end("ROLLBACK;\n");
          }
        }
        if (/^SQL error:/m.test(stdout) && transactional && !finishing) {
          finishing = true;
          child.stdin.end("ROLLBACK;\n");
        }
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
        if (transactional && !finishing) {
          finishing = true;
          child.stdin.end("ROLLBACK;\n");
        }
      });
      child.stdin.on("error", (error) => {
        inputError = error;
      });
      child.once("error", (error) => {
        rejectPromise(
          new Error(`Could not start SQLite CLI at ${this.#executable}: ${error.message}`, {
            cause: error,
          }),
        );
      });
      child.once("close", (code, signal) => {
        const sqlError = /^SQL error:\s*(.+)$/m.exec(stdout)?.[1];
        if (stderr.trim() || sqlError) {
          const detail = sqlError ?? stderr.trim();
          rejectPromise(new Error(`SQLite CLI failed (exit code ${code}): ${detail}`));
          return;
        }
        if (resultError) {
          rejectPromise(resultError);
          return;
        }
        if (code !== 0) {
          const detail = stdout.trim() || `signal ${signal}`;
          rejectPromise(new Error(`SQLite CLI failed (exit code ${code}): ${detail}`));
          return;
        }
        if (inputError) {
          rejectPromise(new Error(`Could not send SQL to SQLite CLI: ${inputError.message}`, {
            cause: inputError,
          }));
          return;
        }
        try {
          resolvePromise(results ?? parseResults(stdout, resultPlan, completionMarker));
        } catch (error) {
          rejectPromise(error);
        }
      });
      if (transactional) {
        child.stdin.write(script);
      } else {
        child.stdin.end(script);
      }
    });
  }
}
