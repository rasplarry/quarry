# Quarry

Quarry is a local database client for PostgreSQL. It can run in a browser during development and can be packaged as a macOS desktop app.

## Features

- PostgreSQL connections with optional SSL.
- SSH tunnel support with password, private key text, or local key path.
- Saved connection profiles with tags.
- Database, schema, table, view, and custom type browsing.
- SQL editor with tabs, formatting, execution history, and favorites.
- Data grid with paging, filtering, sorting, row editing, copy, import, and export.
- Structure view for columns, indexes, constraints, and table metadata.
- Optional SQL generation using your own OpenAI API key.

## Requirements

- Bun
- macOS for desktop packaging

## Run Locally

```sh
bun install
bun run dev
```

The local server prints the app URL. By default it runs at:

```txt
http://localhost:5177
```

## Desktop App

Run the app with Electron:

```sh
bun run desktop
```

Build a macOS DMG:

```sh
bun run dist:mac
```

The generated DMG is written to `dist/`.

## Development

TypeScript is the editable source.

- `public/app.ts` builds to `build/app.js`.
- `src/server.ts` builds to `build/server.js`.
- `src/shared/types.ts` contains shared types.

Useful commands:

```sh
bun run typecheck
bun run build:ts
```

Generated JavaScript is written to `build/`.

## Local Data

Quarry stores connection profiles, settings, history, favorites, and cached catalog metadata locally on the machine running the app.

SSH private keys can be stored as local file paths. When a connection uses a key path, Quarry reads the key from the local filesystem at connection time.

The AI SQL feature is optional. When enabled, Quarry sends the selected prompt, SQL context, and optionally schema context to OpenAI using the API key saved in Settings.

## Workspace interaction

- Click a data or SQL result row to expand every field below it. Values wrap without a height cutoff; JSON is formatted. Each field has a copy action. The optional Inspector opens only when requested.
- Use arrow keys to move between cells, Enter/Space to expand, F2/double-click to edit, and Escape to cancel. Enter saves a cell draft; Shift+Enter inserts a newline; Tab moves to the next cell.
- Empty strings and SQL NULL are distinct. Use **Set NULL** in row details for NULL. JSON input is validated before an edit is queued.
- Row edits are pending until **Save**. **Discard** restores the loaded snapshot. Refresh, sort, paging and filter application require pending changes to be saved or discarded first. Failed saves keep the draft.
- A new row uses database defaults for omitted fields. Duplicate rows omit default-generated fields. Deleting an unsaved new row cancels its insertion.
- SQL drafts, tab names and the active SQL tab are stored locally per connection and database. Reopen a closed SQL tab with Shift+Cmd/Ctrl+T during the current session. Query results and pending database edits are not restored after quitting; the app guards closing with pending work.
- Page search searches only loaded table rows, including nested JSON. Database filters execute SQL against the table; editing a filter draft does not change the filters used by refresh until **Apply filters**.
- Multiple SQL result sets remain accessible even when the first statement returns no rows. Result search, expandable rows, CSV/JSON downloads, and a numeric bar chart are available. Charts display the first 50 numeric values with a zero baseline; NULL values are omitted.
- Query execution is tied to its original tab. **Stop** requests PostgreSQL cancellation. Operations on a shared PostgreSQL session are serialized to keep transactions from interleaving. SQL statements have a two-minute server timeout.
- Favorites are scoped by connection and database and preserve the exact SQL text. Opening a favorite restores its database context before opening the draft.

## Keyboard shortcuts

Use **Cmd** on macOS and **Ctrl** elsewhere. Commands and shortcuts are also available at the bottom of the left rail.

| Shortcut | Action |
| --- | --- |
| Cmd/Ctrl+K | Search commands |
| Cmd/Ctrl+/ | Show all shortcuts |
| Cmd/Ctrl+T / Shift+Cmd/Ctrl+T | New / reopen SQL tab |
| Cmd/Ctrl+W | Close current tab |
| Ctrl+Tab / Shift+Ctrl+Tab | Next / previous tab |
| Cmd/Ctrl+1 / 2 / 3 | SQL / Data / Structure |
| Cmd/Ctrl+Enter / Shift+Cmd/Ctrl+Enter | Run current statement / all SQL; apply AND / OR filters in Data |
| Cmd/Ctrl+. | Cancel current query |
| Cmd/Ctrl+S | Save row/structure edits, or save SQL to Favorites |
| Cmd/Ctrl+F / Shift+Cmd/Ctrl+F | Search visible data / edit database filters |
| Cmd/Ctrl+P | Find a table |
| Cmd/Ctrl+R | Refresh table or structure |
| Cmd/Ctrl+L / Alt+Cmd/Ctrl+L | Focus SQL / format SQL |
| Shift+Cmd/Ctrl+L | Collapse expanded rows |
| Shift+Cmd/Ctrl+N | Add row |
| Alt+Cmd/Ctrl+N | New connection |
| Cmd/Ctrl+B / Cmd/Ctrl+, | Toggle sidebar / settings |
| Alt+Cmd/Ctrl+C | Copy the focused cell's complete value |

## Regression tests

```sh
bun run test
bun run build:ts
bun run dist:mac
```

The value and SQL parsing tests cover type preservation, invalid JSON, nested JSON search, clean exports, malformed CSV, empty CSV values, quoted SQL, dollar-quoted bodies and nested SQL comments. Live PostgreSQL and rendered UI validation require an isolated test database.

For an isolated Electron smoke test, set `QUARRY_USER_DATA_DIR` to a temporary absolute directory and `LOCAL_DB_STUDIO_DESKTOP_PORT` to a free local port. Normal launches retain the existing user data path.
