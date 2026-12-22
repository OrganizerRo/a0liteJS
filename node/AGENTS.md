# Node.js DOX

## Purpose

The isolated native-Windows Node.js migration workspace. It does not replace or access the Python application or its data.

## Ownership

| Path | Owns |
| --- | --- |
| `package.json` | ESM package boundary and native-host build and test commands |
| `package-portable.js` | Portable bundle command-line entry point |
| `a0litejs.cmd`, `src/main.js` | Windows launcher, version warning and one-shot help command |
| `build-pty-host.cmd`, `native/pty-host.c` | Pelles C build and native ConPTY process host |
| `PORTABLE.md`, `src/package-portable.js` | Portable bundle requirements, contents and builder |
| `out/portable/` | Generated portable application output |
| `src/core/abort.js` | Cooperative cancellation fallback for runtimes without native abort reasons |
| `src/core/application-database.js` | Safe initialization and identification of the application SQLite database |
| `src/core/extensions.js` | Extension calls, hooks, wrappers and dispatch |
| `src/core/commands.js` | Command registration, lookup and invocation |
| `src/core/config.js` | Global and personal folder-scoped SQLite settings and process-local snapshots |
| `src/core/kernel.js` | Message dispatch, error handling and serialized turns |
| `src/core/paths.js` | Bootstrap directory configuration and SQLite CLI location |
| `src/core/pty.js` | Extensible Node adapter for the native ConPTY host |
| `src/core/sqlite.js` | SQLite CLI process adapter, safe value encoding and transactions |
| `src/core/storage-directory.js` | App-owned storage directory creation and Windows permissions |
| `src/core/ui.js` | Plain output and error reporting |
| `test/` | Node.js contract and SQLite integration tests |

## Local Contracts

- Use ECMAScript modules and Node.js built-ins at runtime. The x64 ConPTY host is C source built with Pelles C; do not add npm dependencies without explicit approval.
- Do not require Python at runtime.
- Keep this application and its generated output separate from the Python application and its storage. Never import or modify Python data implicitly.
- Preserve the Python application's documented behavior unless an approved decision changes it.
- Extension targets are explicit strings. Hook order is ascending; equal orders retain registration order.
- An extension call shares one `Call` object across its hooks and wrappers. Its `_extras` is call-local.
- Synchronous targets accept synchronous hooks and wrappers; asynchronous targets accept both.
- `answer()` returns a `Turn` immediately. Its `promise` settles with that turn's result or error; turns run in order.
- Cancellation is cooperative: `Turn.abort()` signals the message handler, which must observe the `AbortSignal`; an aborted queued turn is skipped.
- On runtimes without native abort reasons, turns use a compatibility signal with `aborted`, `reason`, `onabort`, event listeners and `throwIfAborted`. It is not a native `AbortSignal` and may be rejected by Node APIs or plugins.
- `attempt()` reports ordinary errors through `ui.fail()` and propagates abort errors.
- Kernel output is plain stdout/stderr. `spawnShell()` starts a persistent `%ComSpec%` shell in a Windows ConPTY; interactive UI and agent terminal-tool wiring are not implemented.
- The native host requires Windows 10 version 1809 or newer. It launches the shell suspended, assigns it to a kill-on-close job before resuming, and uses the process handle/job for teardown rather than PID lookup.
- `out/pty-host.exe` is a generated x64 build artifact, not source. Runtime use fails explicitly if it is missing; the portable bundle includes it.
- `npm run package:portable` builds `out/portable/` with the launcher, ESM source, license and native host. It does not bundle Node.js or SQLite CLI, and refuses an existing output directory without its `.a0litejs-portable` marker.
- The portable bundle targets x64 Windows 10 version 1809 or newer and requires Node.js 22+ and SQLite CLI 3.0.8+ at runtime. It does not install software or import Python data.
- `a0litejs.cmd help`, `/help` and `--help` list registered commands. Unknown commands and starting without arguments fail; interactive sessions are not implemented.
- Node.js and SQLite are installed separately, not bundled. Node below 22 gets a non-blocking security and compatibility warning; Node 14.21.3 is an end-of-life runtime, tested only with focused checks.
- `a0litejs.config.json` beside the application, or the file named by `A0LITE_NODE_CONFIG`, configures `directories.data` and `directories.sqliteTools`. Resolve relative paths against the config file. An explicitly selected missing file is an error.
- The data root is `A0LITE_NODE_HOME`, then `directories.data`, then `data/` beside the application; never use Python's `A0LITE_HOME`. The database is `state.sqlite3` there. Existing LocalAppData data is not moved.
- SQLite CLI 3.0.8 or newer is `sqlite3.exe` in `directories.sqliteTools`, or the first `sqlite3.exe` in an absolute `PATH` entry. Empty and relative entries are ignored. A selected missing or unsupported executable is an error, not a reason to try another. SQLite is checked when application storage opens; help does not require it. `out/` is ignored and holds the generated host, portable output and SQLite test fixture.
- A new settings storage directory is marked as app-owned and grants inheritable full control to Everyone. Reapply access to the marked directory and identified database when opening them, including after relocation. Refuse an unmarked existing directory and never change its ACL. Everyone can read or alter app data; this is not secret storage. Access can still be restricted by parent directories.
- Launch SQLite with `child_process.spawn`, no shell and `-init NUL` so user SQLite startup files cannot run. Encode values as hex-only SQLite expressions; never interpolate raw values. Execute each SQL batch as one input line inside a `BEGIN IMMEDIATE` transaction with a 5-second busy timeout. This makes SQLite stop the batch at its first SQL error, including on 3.0.8, before a commit can be sent.
- Use the CLI's typed `insert` output mode and temporary result tables to recover column names without JSON1 or header support. Result columns must use unique simple ASCII identifiers; strings with NUL cannot be bound as text, and TEXT results containing NUL are unsupported because the CLI truncates them. Reject SQLite integer results outside JavaScript's safe integer range; cast them to text when exact large values are needed. Validate transaction results before committing, and roll back on invalid results.
- Global and personal folder-scoped settings are JSON objects in an app-identified SQLite database. Never modify an unrecognized database or recreate a missing one in existing app-owned storage. Open one settings handle at process start; it keeps its snapshot as local saves and deletes update it. Version-checked writes preserve concurrent edits without loading them into the process snapshot. A non-persistent save stays in memory.
- Personal folder scopes follow the real working directory and its ancestors, closest winning. `createFolderScope()` explicitly creates the current folder's scope. Saves and deletes target the closest existing scope, or global settings when none exists. Scopes inside the application use application-relative identities; outside scopes use absolute Windows paths.
- Do not create or require junctions or symbolic links. This workspace does not import Python data or store shared project settings, chats, secrets, or trust decisions.

## Work Guidance

- Example bootstrap file: `{"directories":{"data":"data","sqliteTools":"out"}}`. Only paths for implemented directories are accepted.
- `npm test` builds the x64 ConPTY host first. Pelles C is expected at `%ProgramFiles%\PellesC`; set `PELLESC_HOME` to use another installation.
- `npm run package:portable` builds and stages the portable folder at `out\portable`; the package includes no toolchain or SQLite CLI.
- Set `A0LITE_TEST_SQLITE` to a specific `sqlite3.exe` to run the test suite against that CLI.
- Keep each module responsible for its own concepts and add focused tests for new or changed behavior.
- Do not implement the interactive UI, terminal-tool wiring, data import, shared project settings, chats, secrets, trust, installation or release behavior until its milestone is approved.

## Verification

- Run `npm test` from this directory on Node 22 or newer with Pelles C for x64 and SQLite CLI 3.0.8 or newer at `out\sqlite3.exe`; JSON1 is not required. This builds and tests the ConPTY host and packaged bundle. `npm run package:portable` creates `out\portable`; exercise its launcher through `cmd.exe`.

## Child DOX Index

No child contracts.
