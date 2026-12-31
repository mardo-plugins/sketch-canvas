// JSON Canvas 1.0, https://jsoncanvas.org/spec/1.0/. Keep source objects
// intact. Only the explicitly requested field or collection may change.
const record = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v) => typeof v === "string";
const sides = ["left", "right", "top", "bottom"];
const ends = ["none", "arrow"];
const backgrounds = ["ratio", "cover", "repeat"];
const color = (v) => str(v) && /^(?:[1-6]|#[0-9a-f]{6})$/i.test(v);
const validSide = v => sides.includes(v);
const validEnd = v => ends.includes(v);
const legacyColors = ["accent", "success", "warning", "error", "info"];
const field = { text: "text", group: "label", link: "url", file: "file" };
function requireValid(condition) {
  if (!condition) throw Error("Invalid canvas structure");
}
function optional(obj, name, valid) {
  if (Object.hasOwn(obj, name)) requireValid(valid(obj[name]));
}
function validObjects(list) {
  const ids = new Set();
  for (const x of list) {
    requireValid(record(x) && str(x.id) && x.id.length);
    ids.add(x.id);
  }
  requireValid(ids.size === list.length);
  return ids;
}

export function validate(raw, legacy) {
  requireValid(record(raw));
  optional(raw, "nodes", Array.isArray);
  optional(raw, "edges", Array.isArray);
  const { nodes = [], edges = [] } = raw;
  const ids = validObjects(nodes);
  validObjects(edges);
  for (const n of nodes) {
    if (legacy && !Object.hasOwn(n, "type")) {
      for (const k of ["x", "y"]) optional(n, k, Number.isFinite);
      for (const k of ["w", "h"]) optional(n, k, v => Number.isFinite(v) && v > 0);
      for (const k of ["title", "body", "color"]) optional(n, k, str);
      continue;
    }
    requireValid(Object.hasOwn(field, n.type) && str(n.type));
    // Some exporters preserve subpixel positions. Keep these intact on drag.
    requireValid(Number.isFinite(n.x) && Number.isFinite(n.y));
    requireValid(Number.isSafeInteger(n.width) && n.width > 0 && Number.isSafeInteger(n.height) && n.height > 0);
    optional(n, "color", color);
    if (n.type === "group") {
      optional(n, "label", str);
      optional(n, "background", str);
      optional(n, "backgroundStyle", (v) => backgrounds.includes(v));
    } else requireValid(str(n[field[n.type]]));
    if (n.type === "file") optional(n, "subpath", (v) => str(v) && v.startsWith("#"));
  }
  for (const e of edges) {
    const old = legacy && !Object.hasOwn(e, "fromNode");
    requireValid(ids.has(old ? e.from : e.fromNode) && ids.has(old ? e.to : e.toNode));
    optional(e, "label", str);
    if (!old) {
      optional(e, "color", color);
      optional(e, "fromSide", validSide);
      optional(e, "toSide", validSide);
      optional(e, "fromEnd", validEnd);
      optional(e, "toEnd", validEnd);
    }
  }
  return raw;
}

function nextId(raw) {
  const used = new Set([...(raw.nodes || []), ...(raw.edges || [])].map((x) => x.id));
  let n = 1;
  while (used.has("mardo-" + n)) n++;
  return "mardo-" + n;
}

export function mutate(raw, legacy, data) {
  const { action, id } = data;
  const model = { ...raw };
  const nodes = raw.nodes || [], edges = raw.edges || [];
  if (action === "add") {
    requireValid(str(data.type) && Object.hasOwn(field, data.type));
    const count = nodes.length, name = "Card " + (count + 1);
    const pos = {
      id: nextId(raw),
      x: data.x ?? 64 + (count % 4) * 248,
      y: data.y ?? 64 + Math.floor(count / 4) * 168,
    };
    let node;
    if (legacy && data.type === "text") {
      node = { ...pos, w: 220, h: 120, title: name, body: "", color: "accent" };
    } else {
      node = {
        ...pos,
        type: data.type,
        width: 240,
        height: 144,
        [field[data.type]]: data.type === "text" ? name : "",
      };
    }
    if (data.type === "group") model.nodes = [{ ...node, width: 480, height: 320, label: "Group" }, ...nodes];
    else model.nodes = [...nodes, node];
  } else if (action === "connect") {
    const { from, to } = data;
    const ends = legacy && nodes.every((n) => !n.type) ? { from, to } : { fromNode: from, toNode: to };
    model.edges = [...edges, { id: nextId(raw), ...ends }];
  } else if (action === "delete-node") {
    requireValid(nodes.some((n) => n.id === id));
    model.nodes = nodes.filter((n) => n.id !== id);
    if (raw.edges) {
      model.edges = edges.filter((e) => (e.fromNode ?? e.from) !== id && (e.toNode ?? e.to) !== id);
    }
  } else if (action === "delete-edge") {
    requireValid(edges.some((e) => e.id === id));
    model.edges = edges.filter((e) => e.id !== id);
  } else if (action === "node" || action === "edge") {
    const edge = action === "edge";
    const name = edge ? "edges" : "nodes", list = raw[name];
    const original = list?.find((x) => x.id === id);
    requireValid(original && record(data.patch));
    const allowed = edge ? ["label", "fromSide", "toSide", "fromEnd", "toEnd", "color"] : original.type
      ? [
        "x",
        "y",
        "width",
        "height",
        "color",
        field[original.type],
        ...(original.type === "group"
          ? ["background", "backgroundStyle"]
          : original.type === "file"
          ? ["subpath"]
          : []),
      ]
      : ["x", "y", "w", "h", "color", "title", "body"];
    const updated = { ...original };
    for (const [k, v] of Object.entries(data.patch)) {
      requireValid(allowed.includes(k));
      if (k === "color" && v !== null) requireValid(color(v) || (legacy && legacyColors.includes(v)));
      if (v === null) delete updated[k];
      else updated[k] = v;
    }
    model[name] = list.map((x) => x === original ? updated : x);
    // Source validation already checked all endpoints and uniqueness. A
    // property patch cannot change an ID, endpoint, type or array length.
    if (!edge) {
      validate({nodes:[updated]},legacy);
      return model;
    }
  } else throw Error("Unknown canvas operation");
  return validate(model, legacy);
}
