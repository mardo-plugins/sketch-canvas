// Markdown stays the source of truth for fenced boards. A .canvas is raw JSON.
import { layoutSteps, inspect, svgSteps, outlineSteps, mergeSteps, markdownRows } from "./graph.js";
import { mutate, validate } from "./model.js";
import { copyWriter } from "./output.js";
const PAGE =
  `<link rel="stylesheet" href="plugin:canvas.css"/><div class="sc-shell"></div><script type="module" src="plugin:canvas.js"></script>`;

function precise(text) {
  // Numeric-looking IDs in quoted strings should not trigger a full reviver.
  return !!JSON.rawJSON && /[:,\[][ \t\r\n]*(?:-0(?![\d.])|-?\d{16}|-?\d{8,}\.|-?\d+\.\d{8}|-?\d+(?:\.\d+)?[eE][+-]?\d{3})/.test(text);
}
function parseBoard(text, writing) {
  if (/^[ \t\r\n]*$/.test(text)) return {};
  // A custom field can hold a 64-bit ID or a high precision decimal. Only
  // pay for a reviver on saves where double conversion could lose digits.
  // A numeric root must still fail validation. Wrapping it in a raw JSON
  // object would make it look like a board with no nodes or edges.
  if (!writing || !precise(text) || !/^[ \t\r\n]*\{/.test(text)) return JSON.parse(text);
  const raw = JSON.parse(text, (key, value, context) =>
    typeof value === "number" && context?.source && String(value) !== context.source
      ? JSON.rawJSON(context.source)
      : value
  );
  // Geometry participates in numeric validation and editing.
  if (Array.isArray(raw?.nodes)) {
    for (const n of raw.nodes) {
      for (const k of n?.type ? ["x", "y", "width", "height"] : ["x", "y", "w", "h"]) {
        if (JSON.isRawJSON(n?.[k])) n[k] = Number(n[k].rawJSON);
      }
    }
  }
  return raw;
}

function source(doc, path, writing = false, target) {
  const bare = /\.canvas$/i.test(path);
  const boards = [];
  if (!bare) {
    const note = doc.readText({all:true});
    if (/canvas/i.test(note)) for (const b of markdownRows(note)) {
      if (/^(?:mardo-canvas|json-canvas|canvas)$/i.test(b.lang)) boards.push(b);
    }
  }
  const caret = boards.length > 1 ? (target ?? Math.min(...doc.selection())) : 0;
  const block = boards.find(b => b.at[0] <= caret && caret <= b.at[1]) || boards[0];
  if (block?.unclosed) throw Error("Unclosed canvas fence");
  if (!bare && !block && !writing) {
    return { raw: {}, legacy: true, existing: /\.canvas\.md$/i.test(path) };
  }
  const range = block ? [...block.at] : [0, doc.length];
  const original = doc.readText({ range });
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  let prefix = "", suffix = "", body = original;
  if (bare) {
    // Accept one leading BOM. Leave all other whitespace for JSON.parse,
    // which rejects non-JSON separators that String.trim() would silently eat.
    prefix = original.match(/^\uFEFF?[ \t\r\n]*/)[0];
    let end = original.length;
    while (end > prefix.length && /[ \t\r\n]/.test(original[end-1])) end--;
    suffix = original.slice(end);
    body = original.replace(/^\uFEFF/, "");
  } else if (block) {
    const open = /^([ \t]*)(`{3,}|~{3,})[ \t]*(?:mardo-canvas|json-canvas|canvas)[^\r\n]*\r?\n/i.exec(original);
    const close = /^([ \t]*)(`{3,}|~{3,})[ \t]*(?:\r?\n)?(?![\s\S])/m.exec(original);
    if (!open || !close || !close[2].startsWith(open[2]) || close.index < open[0].length) {
      throw Error("Unclosed canvas fence");
    }
    prefix = open[0];
    suffix = eol + close[0];
    body = original.slice(prefix.length, close.index);
  } else {
    range[0] = range[1];
    prefix = (!original || original.endsWith(eol + eol) ? "" : original.endsWith(eol) ? eol : eol + eol) +
      "```mardo-canvas" + eol;
    suffix = eol + "```" + eol;
    body = "";
  }
  const raw = parseBoard(body, writing);
  const legacy = !bare && !(Array.isArray(raw?.nodes) && raw.nodes.length && raw.nodes.every((n) => n?.type));
  validate(raw, legacy);
  return {
    raw,
    legacy,
    range,
    prefix,
    suffix,
    eol,
    precise: precise(body),
    existing: !!block || bare || /\.canvas\.md$/i.test(path),
  };
}

export function onLoad({ mardo, doc }) {
  const editor = doc.id;
  const copy=copyWriter(mardo);
  let disposed = false, active, scene = [], revision, path, error = "";
  let modal, sequence = 0, target, cached, job, output, generation = 0;
  function notice(text) {
    const info = live();
    if (info?.window) modal = {id:"board-report-"+(++sequence),kind:"text",
      at:{window:info.window,place:"modal"},text};
  }
  function live() {
    if (disposed) return null;
    const info = mardo.editorInfo({ editor });
    return info && !info.capped ? info : null;
  }
  function current(filename) {
    if (cached && !cached.precise && revision === doc.version && filename === path &&
        (active || /\.canvas$/i.test(path))) return cached;
    return source(doc, filename, true, active ? target : undefined);
  }
  function refresh(message = "", updated) {
    scene = [];
    cached = null;
    const info = live();
    if (!info) { revision = undefined; return; }
    const nextPath = info.path || "";
    if (nextPath !== path) { active = undefined; target = undefined; }
    path = nextPath;
    revision = doc.version;
    error = message;
    try {
      const model = updated || source(doc, path, false, target);
      if (model.range) cached = model;
      target = model.range?.[0];
      active ??= model.existing;
      if (active) {
        scene.push({
          id: "canvas-view",
          kind: "html",
          at: { editor, place: "view" },
          html: PAGE,
          data: {
            nodes: model.raw.nodes || [],
            edges: model.raw.edges || [],
            legacy: model.legacy,
            version: revision,
            error,
          },
        });
      }
    } catch {
      error = "Canvas unavailable. Check the JSON, node IDs, connections and closing fence.";
    }
  }
  function save(src, raw, skipSame) {
    const json = JSON.stringify(raw,null,2);
    const text = src.prefix + (src.eol === "\n" ? json : json.replace(/\n/g,src.eol)) + src.suffix;
    if (skipSame && src.existing && text.length===src.range[1]-src.range[0] && doc.readText({range:src.range}) === text) return true;
    if (!doc.edit({range:src.range,text})) return false;
    target = src.range[0];
    active = true;
    // The model has already been validated. Reuse it only for this revision.
    refresh("", src.existing && !src.precise && /\.canvas$/i.test(path)
      ? {...src,raw,range:[0,doc.length]} : undefined);
    return true;
  }
  function change(data, fromUI) {
    const info = live();
    if (!info) return;
    if (fromUI && (data.version !== revision || revision !== doc.version || path !== (info.path || ""))) {
      return refresh("Canvas changed. Review the latest version before retrying.");
    }
    try {
      const src = current(info.path || "");
      target = src.range[0];
      const updated = mutate(src.raw, src.legacy, data);
      if (!save(src,updated,false)) refresh("Canvas is read-only.");
    } catch {
      refresh("Invalid canvas edit. The source was left unchanged.");
    }
  }
  function* arrange(src,steps) {
    const next=yield* steps;
    if (next===src.raw) return null;
    const large=(next.nodes?.length || 0)+(next.edges?.length || 0)>1024;
    if (large) yield;
    validate(next,src.legacy);
    if (large) yield;
    return next;
  }
  async function advance() {
    const task = job;
    job = null;
    if (!task || task.changed()) return;
    try {
      const start = Date.now();
      let part;
      do { part = task.steps.next(); } while (!part.done && Date.now()-start < 9);
      if (!part.done) { job = task; return; }
      if (task.src) {
        if (part.value && !save(task.src,part.value,true)) notice("Canvas is read-only.");
        return;
      }
      await copy(part.value,task.command,task);
    } catch (err) { if (!task.changed()) notice(err.message); }
  }
  async function tools(command, info) {
    const before = doc.version, filename = info.path || "", window = info.window, token = generation;
    const task = {window,command,sourceFocused:()=>live()?.focused};
    const changed = () => {
      const now = live();
      return !now || token !== generation || (!task.opening && now.focused === false) || now.window !== window ||
        doc.version !== before || (now.path || "") !== filename;
    };
    task.changed=changed;
    try {
      if (command === "paste-json") {
        if (/\.canvas$/i.test(filename)) return notice("Insert a separate board in a Markdown document.");
        const clip = await mardo.clipboard({mode:"read"});
        if (changed()) return;
        if (!clip || !clip.trim()) return notice("No board inserted. Check the clipboard and document revision.");
        const raw = validate(parseBoard(clip.replace(/^\ufeff/,""),true),false);
        const eol = doc.readText({all:true}).includes("\r\n") ? "\r\n" : "\n";
        const code = "~~~json-canvas"+eol+JSON.stringify(raw,null,2).replace(/\n/g,eol)+eol+"~~~"+eol;
        const end = doc.length;
        if (!doc.edit({range:[end,end],text:eol+eol+code})) return notice("Canvas is read-only.");
        target = end+2*eol.length;
        active = true;
        return refresh();
      }
      const src = current(filename);
      if (!src.existing && command !== "merge-outline") return notice("Open a board first.");
      const data = src.raw;
      if (command === "inspect") {
        const report = inspect(data);
        const list = ids => ids.slice(0,25).join(", ") || "none";
        return notice("Isolated ("+report.orphans.length+"): "+list(report.orphans)+
          "\nCyclic components ("+report.cycles.length+"): "+list(report.cycles.map(ids=>"["+list(ids)+"]")));
      }
      if (command.startsWith("copy-")) {
        output=task;
        let text;
        if (command === "copy-json") {
          const nodes = (data.nodes || []).map(n=>n.type ? n : {...n,type:"text",x:n.x??64,y:n.y??64,
            width:Math.ceil(n.w??220),height:Math.ceil(n.h??120),text:[n.title,n.body].filter(Boolean).join("\n"),
            color:({accent:"6",info:"5",error:"1",success:"4",warning:"3"})[n.color] || n.color || "6"});
          const edges = (data.edges || []).map(e=>e.fromNode ? e : {...e,fromNode:e.from,toNode:e.to});
          text = JSON.stringify(validate({...data,nodes,edges},false),null,2);
        } else {
          task.steps=command==="copy-svg" ? svgSteps(data) : outlineSteps(data);
          job=task;
          return advance();
        }
        await copy(text,command,task);
        return;
      }
      let steps;
      if (command === "merge-outline") {
        const range = [...doc.selection()].sort((a,b)=>a-b);
        const text = range[0] !== range[1] ? doc.readText({range}) : await mardo.clipboard({mode:"read"});
        if (changed()) return;
        if (!text) return notice("Select an outline or copy it first. Retry after any edits.");
        steps = mergeSteps(data,text);
      } else steps = layoutSteps(data,command.slice(7));
      job = {steps:arrange(src,steps),src,changed};
      return advance();
    } catch (err) { if (!changed()) notice("Canvas unchanged. "+err.message); }
  }
  refresh();
  return {
    on: {
      pause() {
        if (live() && revision !== doc.version) refresh();
      },
      editorChanged() {
        const info = live();
        if (!info || (info.focused === false && !output?.opening)) { generation++; job = null; }
        if (!info || revision === undefined || (info.path || "") !== path) refresh();
      },
      dismiss({id}) { if (modal?.id === id) modal = null; },
      alarm({id}) { if (id==="canvas-export") return advance(); },
      command({ command }) {
        generation++;
        output = job = null;
        const info = live();
        if (!info) return;
        modal = null;
        if (!active) target = undefined;
        if (/^(?:layout-(grid|tree|force|swimlane)|inspect|copy-(svg|outline|json)|merge-outline|paste-json)$/.test(command))
          return tools(command,info);
        if (command === "toggle-canvas") {
          active = !active;
          refresh();
          return;
        }
        const type = new Map([["add-node", "text"], ["add-file", "file"], ["add-link", "link"], [
          "add-group",
          "group",
        ]]).get(command);
        if (type) change({ action: "add", type }, false);
      },
      message({ id, data }) {
        if (id !== "canvas-view" || !active || !data || typeof data !== "object" || !live()) return;
        if (data.action === "exit") {
          active = false;
          scene = [];
          error = "";
          return;
        }
        change(data, true);
      },
    },
    onRender() {
      const info = live();
      if (!info) return [];
      if (error && !scene.length && info.focused && info.window) {
        return [{
          id: "canvas-error",
          kind: "text",
          at: { window: info.window, place: "bottom-right" },
          style: "color: var(--mardo-warning)",
          text: error,
        }];
      }
      if (job) return [...scene,{id:"canvas-export",kind:"alarm",at:{scope:"session"},time:Date.now()+1}];
      return modal && info.focused && modal.at.window === info.window ? [...scene,modal] : scene;
    },
    onUnload() {
      disposed = true;
      cached = output = job = null;
      scene = [];
      active = false;
    },
  };
}
