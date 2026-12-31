// WebKit view. Content is assigned to native input values or text nodes only.
const PALETTE = ["#e45454", "#e58636", "#d8b12a", "#48a96e", "#38a5c8", "#9665d7"];
const LEGACY = ["accent", "info", "success", "warning", "error"];
export function paint(value) {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  if (/^[1-6]$/.test(value)) return PALETTE[Number(value) - 1];
  return "var(--mardo-" + (LEGACY.includes(value) ? value : "muted") + ")";
}
export function box(n) {
  return {
    x: n.x ?? 64,
    y: n.y ?? 64,
    w: Math.max(1, (n.type ? n.width : n.w) ?? 220),
    h: Math.max(1, (n.type ? n.height : n.h) ?? 120),
  };
}
const vectors = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
// A regular connector between coincident centers runs behind the card.
// Route loops around the outside, respecting both explicitly chosen ports.
function loop(r, e) {
  const from = e.fromSide || e.toSide || "right", to = e.toSide || from;
  const [vx, vy] = vectors[from], [wx, wy] = vectors[to];
  const x = r.x + r.w * (1 + vx) / 2, y = r.y + r.h * (1 + vy) / 2;
  if (from === to) {
    const gap = Math.min(14, (vx ? r.h : r.w) / 4);
    const point = (out, side) => (x + vx * out - vy * side) + " " + (y + vy * out + vx * side);
    return {
      d: `M${point(0, -gap)} C${point(48, -28)} ${point(48, 28)} ${point(0, gap)}`,
      x: x + vx * 36, y: y + vy * 36,
    };
  }
  const u = r.x + r.w * (1 + wx) / 2, v = r.y + r.h * (1 + wy) / 2;
  const a = x + vx * 32, b = y + vy * 32, c = u + wx * 32, d = v + wy * 32;
  const points = [[x, y], [a, b]];
  if (vx && wx) points.push([a, r.y - 32], [c, r.y - 32]);
  else if (vy && wy) points.push([r.x + r.w + 32, b], [r.x + r.w + 32, d]);
  else points.push(vx ? [a, d] : [c, b]);
  points.push([c, d], [u, v]);
  const [lx, ly] = points[2], [rx, ry] = points.at(-3);
  return { d: "M" + points.map(p => p.join(" ")).join(" L"), x: (lx + rx) / 2, y: (ly + ry) / 2 };
}
export function curve(a, b, e) {
  const from = e.fromNode ?? e.from;
  if (a === b || (from != null && from === (e.toNode ?? e.to))) return loop(a, e);
  const dx = b.x + b.w / 2 - a.x - a.w / 2, dy = b.y + b.h / 2 - a.y - a.h / 2;
  // Intersect the ray between centers with each box independently. A broad
  // card can connect from its bottom to the side of a tall one.
  function side(rect, x, y) {
    const across = Math.abs(x) * rect.h, down = Math.abs(y) * rect.w;
    if (across > down || (across === down && x*y >= 0)) return x < 0 ? "left" : "right";
    return y < 0 ? "top" : "bottom";
  }
  const dist = Math.max(40, Math.min(240, Math.hypot(dx, dy) * 0.38));
  function anchor(r, side) {
    const [vx, vy] = Object.hasOwn(vectors, side) ? vectors[side] : vectors.right;
    const x = r.x + r.w * (1 + vx) / 2, y = r.y + r.h * (1 + vy) / 2;
    return [x, y, x + vx * dist, y + vy * dist];
  }
  const [x, y, c, d] = anchor(a, e.fromSide || side(a,dx,dy));
  const [u, v, g, h] = anchor(b, e.toSide || side(b,-dx,-dy));
  return {
    d: `M${x} ${y} C${c} ${d} ${g} ${h} ${u} ${v}`,
    controls: [c,d,g,h],
    x: (x + 3 * c + 3 * g + u) / 8,
    y: (y + 3 * d + 3 * h + v) / 8,
  };
}

export function mount(item) {
  const shell = item.querySelector(".sc-shell");
  if (!shell || shell.childElementCount) return;
  function make(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function svg(tag, attrs = {}) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }
  function button(text, click, cls = "sc-btn") {
    const b = make("button", cls, text);
    b.type = "button";
    b.onclick = click;
    return b;
  }
  let model, frame = 0, pending = null, connecting = false, origin = null, drag = null, ox = 0, oy = 0;
  const queue = [], links = [];
  let nodes = new Map();
  function submit(data) {
    queue.push(data);
    pump();
  }
  function pump() {
    if (pending || !queue.length || !model) return;
    pending = queue.shift();
    mardo.send({ id: "canvas-view", data: { ...pending, version: model.version } });
  }
  const tools = make("div", "sc-tools"), status = make("span", "sc-status");
  const toolbar = make("header", "sc-toolbar");
  const viewport = make("div", "sc-stage-wrap"), stage = make("div", "sc-stage");
  const lines = svg("svg", { class: "sc-edges" }), cards = make("div", "sc-cards");
  const empty = make("div", "sc-empty", "Add a card, link, file or group to start.");
  const inspector = make("form", "sc-inspector");
  inspector.hidden = true;
  stage.append(lines, cards, empty);
  viewport.append(stage);
  toolbar.append(tools, status);
  shell.append(toolbar, inspector, viewport);
  shell.tabIndex = -1;
  for (const type of ["text", "file", "link", "group"]) {
    tools.append(button("+ " + (type === "text" ? "Card" : type[0].toUpperCase() + type.slice(1)), () => {
      const shift = (model.nodes.length % 6) * 32;
      submit({
        action: "add",
        type,
        x: Math.round(viewport.scrollLeft + 72 + shift - ox),
        y: Math.round(viewport.scrollTop + 72 + shift - oy),
      });
    }));
  }
  const connect = button("Connect", () => {
    connecting = !connecting;
    origin = null;
    updateStatus();
    shell.focus();
  });
  tools.append(connect, button("Exit", () => submit({ action: "exit" })));
  shell.onkeydown = (ev) => {
    if (ev.key === "Escape") {
      connecting = false;
      origin = null;
      inspector.hidden = true;
      updateStatus();
    }
  };
  function updateStatus() {
    connect.classList.toggle("active", connecting);
    for (const [id, card] of nodes) card.el.classList.toggle("connect-source", id === origin);
    status.textContent = model.error ||
      (connecting
        ? (origin ? "Choose destination" : "Choose source")
        : model.nodes.length + " nodes · " + model.edges.length + " edges");
  }

  function edit(obj, edge) {
    const fields = edge ? ["label", "color", "fromSide", "toSide", "fromEnd", "toEnd"] : [
      "color",
      ...(obj.type === "group" ? ["background", "backgroundStyle"] : obj.type === "file" ? ["subpath"] : []),
    ];
    const options = {
      fromSide: Object.keys(vectors),
      toSide: Object.keys(vectors),
      fromEnd: ["none", "arrow"],
      toEnd: ["none", "arrow"],
      backgroundStyle: ["cover", "ratio", "repeat"],
    };
    const inputs = [];
    inspector.replaceChildren();
    for (const key of fields) {
      const label = make("label", "", key);
      const el = make(options[key] ? "select" : "input");
      if (options[key]) { for (const v of ["", ...options[key]]) el.append(new Option(v || "Default", v)); }
      el.value = obj[key] ?? "";
      if (key === "color") el.placeholder = "1–6 or #RRGGBB";
      label.append(el);
      inspector.append(label);
      inputs.push([key, el]);
    }
    const save = make("button", "sc-btn", "Apply");
    save.type = "submit";
    inspector.append(
      save,
      button("Cancel", () => {
        inspector.hidden = true;
      }),
    );
    if (edge) {
      inspector.append(button("Delete edge", () => {
        inspector.hidden = true;
        submit({ action: "delete-edge", id: obj.id });
      }));
    }
    inspector.onsubmit = (ev) => {
      ev.preventDefault();
      const patch = {};
      for (const [key, el] of inputs) if (el.value !== (obj[key] ?? "")) patch[key] = el.value || null;
      inspector.hidden = true;
      if (Object.keys(patch).length) submit({ action: edge ? "edge" : "node", id: obj.id, patch });
    };
    inspector.hidden = false;
  }

  function edgeView(e, defs, i) {
    const a = nodes.get(e.fromNode ?? e.from), b = nodes.get(e.toNode ?? e.to);
    if (!a || !b) return;
    const stroke = paint(e.color), markerId = "sc-arrow-" + i;
    const marker = svg("marker", {
      id: markerId,
      viewBox: "0 0 10 10",
      refX: 9,
      refY: 5,
      markerWidth: 7,
      markerHeight: 7,
      orient: "auto-start-reverse",
    });
    marker.append(svg("path", { d: "M0 1 L10 5 L0 9Z", fill: stroke }));
    defs.append(marker);
    const path = svg("path", { class: "sc-edge-line" }), hit = svg("path", { class: "sc-edge-hit" });
    path.style.stroke = stroke;
    if (e.fromEnd === "arrow") path.setAttribute("marker-start", "url(#" + markerId + ")");
    if (e.toEnd !== "none") path.setAttribute("marker-end", "url(#" + markerId + ")");
    const label = svg("text", { "text-anchor": "middle", class: "sc-label", fill: stroke });
    label.textContent = e.label || "";
    hit.onclick = label.onclick = () => edit(e, true);
    lines.append(path, hit, label);
    const link = { a, b, e, path, hit, label };
    links.push(link);
    a.links.push(link);
    if (a !== b) b.links.push(link);
  }

  function positionCard({el,r}) {
    el.style.transform = `translate3d(${r.x + ox}px,${r.y + oy}px,0)`;
    el.style.width = r.w + "px";
    el.style.height = r.h + "px";
  }
  function positionEdge({a,b,e,path,hit,label}) {
    const { d, x, y } = curve(a.r, b.r, e);
    path.setAttribute("d", d);
    hit.setAttribute("d", d);
    label.setAttribute("x", x);
    label.setAttribute("y", y - 5);
  }
  function place(moved) {
    frame = 0;
    if (!moved) return;
    positionCard(moved);
    for (const link of moved.links) positionEdge(link);
  }
  function draggable(handle, n, el, r, resize) {
    handle.onpointerdown = (ev) => {
      if (ev.button || connecting || ev.target.closest("input,button,textarea")) return;
      ev.preventDefault();
      handle.setPointerCapture(ev.pointerId);
      drag = { x: ev.clientX, y: ev.clientY, r: { ...r }, id: n.id, anchor: nodes.get(n.id).anchor };
      el.classList.add("dragging");
    };
    handle.onpointermove = (ev) => {
      if (!drag || n.id !== drag.id) return;
      const dx = Math.round(ev.clientX - drag.x), dy = Math.round(ev.clientY - drag.y);
      if (resize) {
        r.w = Math.max(100, drag.r.w + dx);
        r.h = Math.max(64, drag.r.h + dy);
      } else {
        // Accumulate whole pixels relative to the original subpixel position.
        // Adding and subtracting a large delta directly can lose low bits.
        const { x, y } = drag.anchor;
        r.x = x + (Math.round(drag.r.x - x) + dx);
        r.y = y + (Math.round(drag.r.y - y) + dy);
      }
      if (!frame) frame = requestAnimationFrame(()=>place(nodes.get(n.id)));
    };
    handle.onpointerup = handle.onpointercancel = (ev) => {
      if (!drag || drag.id !== n.id) return;
      const prev = drag.r;
      drag = null;
      el.classList.remove("dragging");
      if (ev.type === "pointercancel") {
        Object.assign(r, prev);
        place(nodes.get(n.id));
        return;
      }
      if (r.x === prev.x && r.y === prev.y && r.w === prev.w && r.h === prev.h) return;
      const patch = resize ? (n.type ? { width: r.w, height: r.h } : { w: r.w, h: r.h }) : { x: r.x, y: r.y };
      submit({ action: "node", id: n.id, patch });
    };
  }
  function card(n, previous) {
    const r = box(n), el = make("article", "sc-card" + (n.type === "group" ? " sc-group" : ""));
    const bar = make("div", "sc-card-bar"), dot = button("", () => edit(n, false), "sc-color-dot");
    dot.title = "Edit color and properties";
    dot.style.background = el.style.borderColor = paint(n.color || "accent");
    const title = make("input", "sc-card-title");
    const key = n.type === "group" ? "label" : !n.type ? "title" : null;
    title.value = key ? n[key] ?? "" : n.type.toUpperCase();
    if (key) title.onchange = () => submit({ action: "node", id: n.id, patch: { [key]: title.value } });
    else bar.classList.add("sc-fixed");
    const del = button("×", () => submit({ action: "delete-node", id: n.id }), "sc-card-del");
    del.title = "Delete node";
    bar.append(dot, key ? title : make("span", "sc-card-title", title.value), del);
    const handle = make("div", "sc-resize");
    el.append(bar);
    if (n.type !== "group") {
      const body = make("textarea", "sc-card-body"),
        field = n.type === "file" ? "file" : n.type === "link" ? "url" : n.type ? "text" : "body";
      body.value = n[field] ?? "";
      body.placeholder = field === "file" ? "Vault path" : field === "url" ? "URL" : "Markdown text";
      body.onchange = () => submit({ action: "node", id: n.id, patch: { [field]: body.value } });
      el.append(body);
    }
    el.append(handle);
    draggable(bar, n, el, r, false);
    draggable(handle, n, el, r, true);
    el.addEventListener("click", (ev) => {
      if (!connecting) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (origin === null) origin = n.id;
      else {
        submit({ action: "connect", from: origin, to: n.id });
        origin = null;
        connecting = false;
      }
      updateStatus();
    }, true);
    // Start a new anchor if the position changed outside the pointer handler.
    const anchor = previous && previous.r.x === r.x && previous.r.y === r.y
      ? previous.anchor : { x: r.x, y: r.y };
    nodes.set(n.id, { el, r, anchor, links: [] });
    cards.append(el);
  }
  function sync() {
    if (!item.data || !Array.isArray(item.data.nodes)) return;
    const incoming = item.data;
    if (model && incoming.version === model.version && !incoming.error && !model.error) return;
    const move = pending?.action==="node" && Object.keys(pending.patch).every(k=>
      ["x","y","w","h","width","height"].includes(k)) && nodes.get(pending.id);
    const id=pending?.id;
    pending = null;
    if (incoming.error) queue.length = 0;
    model = incoming;
    drag = null;
    inspector.hidden = true;
    if (move && !model.error && !stage.inert && model.nodes.length===nodes.size && model.edges.length===links.length) {
      const updated=model.nodes.find(n=>n.id===id);
      if (updated) {
        const r=box(updated);
        if (r.x+ox>=0 && r.y+oy>=0 && r.x+ox+r.w<=parseFloat(stage.style.width) &&
            r.y+oy+r.h<=parseFloat(stage.style.height)) {
          Object.assign(move.r,r);
          place(move);
          pump();
          return;
        }
      }
    }
    cards.replaceChildren();
    links.length = 0;
    const previous = nodes;
    nodes = new Map();
    const defs = svg("defs");
    lines.replaceChildren(defs);
    let left = 0, top = 0, right = 1200, bottom = 800;
    for (const n of model.nodes) {
      const { x, y, w, h } = box(n);
      left = Math.min(left, x - 48);
      top = Math.min(top, y - 48);
      right = Math.max(right, x + w + 96);
      bottom = Math.max(bottom, y + h + 96);
    }
    ox = -left;
    oy = -top;
    stage.style.width = right - left + "px";
    stage.style.height = bottom - top + "px";
    lines.setAttribute("viewBox", [left, top, right - left, bottom - top].join(" "));
    // Build very large views across animation frames. A newer revision
    // invalidates all outstanding work before it can append stale elements.
    let i=0, j=0;
    const large = model.nodes.length+model.edges.length>1000;
    function batch() {
      if (model!==incoming) return;
      const start=Date.now();
      let count=0;
      while (i<model.nodes.length || j<model.edges.length) {
        if (large && (count>=256 || (count%16===0 && Date.now()-start>=7))) {
          stage.inert=true;
          status.textContent="Loading "+(i+j)+" / "+(model.nodes.length+model.edges.length);
          requestAnimationFrame(batch);
          return;
        }
        if (i<model.nodes.length) {
          const n=model.nodes[i++];
          card(n,previous.get(n.id));
          positionCard(nodes.get(n.id));
        } else {
          edgeView(model.edges[j],defs,j);
          positionEdge(links[j++]);
        }
        count++;
      }
      stage.inert=false;
      empty.hidden = !!model.nodes.length;
      if (!nodes.has(origin)) origin = null;
      updateStatus();
      pump();
    }
    batch();
  }
  item.addEventListener("mardodata", sync);
  sync();
}
if (typeof document !== "undefined") {
  for (const item of document.querySelectorAll('mardo-item[item="canvas-view"]')) mount(item);
}
