# A0 Lite JS portable build

This x64 Windows folder is the Node.js migration workspace, separate from the Python application.

Requirements:

- Windows 10 version 1809 or newer, x64
- Node.js 22 or newer on `PATH`
- SQLite CLI 3.0.8 or newer on `PATH`, or configured as `directories.sqliteTools` in `a0litejs.config.json`

Run `a0litejs.cmd help`. The native ConPTY host is included; Pelles C is not needed at runtime. The SQLite CLI and Node.js are not bundled.

By default, application data is stored in `data\` beside this folder. Choose a writable extraction folder or set `directories.data` in `a0litejs.config.json`. New data folders grant Everyone full control; do not treat application data as private. Existing Python data is never imported or changed.

Build this folder from the repository with `npm run package:portable` in `node\`. The output is `node\out\portable\`. Building requires Pelles C for x64.
