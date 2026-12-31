# Sketch Canvas

Open a [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/) .canvas file directly, or use **Toggle Visual Whiteboard View** in Markdown. Existing mardo-canvas fences retain their delimiter and surrounding Markdown. **Add Whiteboard Card** creates a fenced board if needed. Exit returns to the underlying text. Use Mardo's normal Save command to write changes to disk.

Add text, file, link or group nodes with the toolbar. Drag a header to move a node and the corner to resize it. Click the color dot for properties, including a file's #subpath or a group's background reference and style. Reference paths and URLs are editable data. The plugin does not open files, download URLs or load background images.

Choose **Connect**, then the source and destination. Choose the same node twice for a self-loop. Click the line to edit the label, color, sides or arrow ends, or to remove the edge. Preset color strings `"1"` through `"6"` and six-digit hex colors are supported. Node order controls stacking. A new group goes behind the other nodes.

Changes patch the current source object and keep custom JSON properties. Positions can be negative or fractional. JSON Canvas widths and heights must be positive safe integers. JSON formatting can change. Invalid JSON, missing required fields, duplicate IDs, dangling connections and unclosed fences block edits. Fix the source text first. If a different revision arrives while a change is pending, review it and retry the edit.

## Arrange, inspect and share

Use **Canvas** in the command palette. In Markdown, place the cursor inside a `canvas`, `json-canvas` or `mardo-canvas` fence before toggling the view. You can keep several boards in one note.

- **Arrange as grid**, **Arrange as tree**, **Arrange by connection strength** and **Arrange in color lanes** move cards in one undoable edit. Groups carry contained cards. The tree follows outgoing edges and starts a new branch for each unvisited component. Color lanes fall back to node type. Force layout accepts up to 200 independent cards or groups and 2,000 connections between them.
- **Find cycles and isolated cards** lists unconnected nodes and strongly connected components, including self-loops. The modal samples up to 25 IDs per list.
- **Copy Markdown outline** emits a spanning outline with stable HTML comment IDs. Edit the labels, keeping those markers, then choose **Merge selected outline or clipboard**. Select headings and nested list items in a note to start a board, or clear the selection to read the clipboard. Use `[[Notes.md#Data]]` for a file and an HTTP URL for a link. Merging adds missing parent edges and leaves omitted nodes and existing edges intact. Large outlines and layouts run in batches. Beyond 64 levels, an extra comment preserves the depth without more indentation.
- **Copy SVG** includes colored arrows, group labels, clipped text and a simple Markdown preview. Background paths appear as text. **Copy JSON Canvas 1.0** also converts legacy cards. **Insert clipboard JSON as a new board** validates the data and appends a separate fenced board to Markdown.

Only explicit copy, paste or clipboard merge actions use the `clipboard` permission.

If a copy exceeds Mardo’s 4 MiB clipboard limit, the complete export opens in an untitled tab. Save that tab as `.svg`, `.canvas` or `.md`. Repeating the same export refocuses the tab while it remains untouched.

## Install

In Mardo 1.2.8 or newer, open **Settings → Plugins → Install…** and select this folder.

If your catalog lists Sketch Canvas, you can install it from Terminal.

```sh
mardo plugin install mardo.sketch-canvas
```

## Tests

Run `node test/critic-torture.test.mjs` for large cyclic graphs, grouped layouts, SVG bounds and stale clipboard operations in Node and Apple JSC.

Run `node test/run.mjs` from this folder on macOS. It checks JavaScript syntax and runs the plugin against a strict Mardo v1 host double in Node and Apple JavaScriptCore. Set `JSC` to override the system executable location. Render timings measure the synchronous hook alone.

Run `node test/edge-cases.test.mjs` for boundary cases and the 5,000-node, 25,000-edge load, move and save benchmark. Both `test/run.mjs` and `test/edge-cases.test.mjs` also run directly with `jsc -m`. Benchmark times are medians of five runs after one warmup. Node checks the SVG DOM snapshot with the system XML parser. To check the same snapshot from JSC, run `jsc -m test/edge-cases.test.mjs -- --svg | grep '^<svg ' | xmllint --noout --nonet -`.

Run `node test/property.test.mjs` or `jsc -m test/property.test.mjs` for 512 seeded boards. The suite uses the pointer handlers to drag cards out and back, checks custom fields after reopening, and verifies that malformed inputs and dangling connections block writes.

Run `node test/workflow-parity.test.mjs` for seven multi-file journeys in Node and Apple JSC with offline XML checks. For a direct JSC run use `jsc --watchdog=5000 -m test/workflow-parity.test.mjs`.
