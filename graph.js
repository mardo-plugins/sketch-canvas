// Graph operations use IDs, never object keys or paint order as identity.
import { box, curve, paint } from "./canvas.js";

const ends = e => [e.fromNode ?? e.from, e.toNode ?? e.to];
function drain(steps) {
  let part;
  do { part=steps.next(); } while (!part.done);
  return part.value;
}
function* graph(nodes, edges) {
  const out = new Map(), incoming = new Map();
  let count=0;
  for (const {id} of nodes) {
    out.set(id, []);
    incoming.set(id, []);
    if (++count%2048===0) yield;
  }
  for (const edge of edges) {
    const [a,b] = ends(edge);
    out.get(a).push(b);
    incoming.get(b).push(a);
    if (++count%2048===0) yield;
  }
  return {out, incoming};
}

// Two iterative passes find strongly connected components, including self loops.
export function inspect({nodes = [], edges = []}) {
  const {out, incoming} = drain(graph(nodes, edges));
  const orphans = [], cycles = [], ordered = [], seen = new Set();
  for (const {id} of nodes) {
    if (!incoming.get(id).length && !out.get(id).length) orphans.push(id);
    if (seen.has(id)) continue;
    const stack = [{id, next:0}];
    seen.add(id);
    while (stack.length) {
      const top = stack.at(-1), links = out.get(top.id);
      if (top.next === links.length) ordered.push(stack.pop().id);
      else {
        const child = links[top.next++];
        if (!seen.has(child)) {
          seen.add(child);
          stack.push({id:child, next:0});
        }
      }
    }
  }
  while (ordered.length) {
    const start = ordered.pop();
    if (!seen.delete(start)) continue;
    const members = [], queue = [start];
    while (queue.length) {
      const id = queue.pop();
      members.push(id);
      for (const parent of incoming.get(id)) if (seen.delete(parent)) queue.push(parent);
    }
    if (members.length > 1 || out.get(start).includes(start)) cycles.push(members);
  }
  return {orphans, cycles};
}

function* forest(nodes, edges) {
  const {out, incoming} = yield* graph(nodes, edges);
  const ids = nodes.map(n=>n.id), seen = new Set(), rows = [];
  let work=0;
  for (const root of [...ids.filter(id=>!incoming.get(id).length), ...ids]) {
    const stack = [{id:root, depth:0}];
    while (stack.length) {
      if (++work%2048===0) yield;
      const row = stack.pop();
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
      const children = out.get(row.id);
      for (let i=children.length-1;i>=0;i--) stack.push({id:children[i], depth:row.depth+1});
    }
  }
  return rows;
}

// Index group rectangles by position. Keep the largest containing group,
// breaking equal-area ties by original paint order. Each branch stores its
// strongest possible candidate so coincident groups need only one descent.
function groupIndex(groups) {
  if (!groups.length) return null;
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity,rank=Infinity,area=0;
  for (const g of groups) {
    x=Math.min(x,g.x); y=Math.min(y,g.y);
    right=Math.max(right,g.right); bottom=Math.max(bottom,g.bottom);
    rank=Math.min(rank,g.rank); area=Math.max(area,g.area);
  }
  if (groups.length<=8) return {x,y,right,bottom,rank,area,groups};
  const axis=right-x>bottom-y ? "x" : "y";
  groups.sort((a,b)=>a[axis]-b[axis]);
  const mid=groups.length>>1;
  const children=[groupIndex(groups.slice(0,mid)),groupIndex(groups.slice(mid))];
  if (children[1].rank<children[0].rank) children.reverse();
  return {x,y,right,bottom,rank,area,children};
}
function containing(branch,r,best) {
  if (!branch || branch.rank >= (best?.rank ?? Infinity) || branch.area<=r.w*r.h ||
      branch.x>r.x || branch.y>r.y || branch.right<r.x+r.w || branch.bottom<r.y+r.h) return best;
  if (branch.groups) {
    for (const g of branch.groups) {
      if (g.rank < (best?.rank ?? Infinity) && g.area>r.w*r.h && g.x<=r.x && g.y<=r.y &&
          g.right>=r.x+r.w && g.bottom>=r.y+r.h) best=g;
    }
  } else for (const child of branch.children) best=containing(child,r,best);
  return best;
}

export function layout(data,mode) { return drain(layoutSteps(data,mode)); }
export function* layoutSteps(data, mode) {
  const {nodes = [], edges = [], ...other}=data;
  let work=0;
  const groups = nodes.filter(n=>n.type==="group").map(n=>{
    const {x,y,w,h}=box(n);
    return {n,x,y,right:x+w,bottom:y+h,area:w*h};
  });
  groups.sort((a,b)=>b.area-a.area);
  groups.forEach((g,i)=>{g.rank=i;});
  const root=groupIndex(groups);
  const owner = new Map(), units = [], links = [];
  for (const n of nodes) {
    if (++work%1024===0) yield;
    const r = box(n);
    const group = containing(root,r);
    owner.set(n.id, group?.n || n);
    if (owner.get(n.id) === n) units.push(n);
  }
  if (mode==="tree" || mode==="force") for (const e of edges) {
    if (++work%2048===0) yield;
    const a = owner.get(e.fromNode ?? e.from).id, b = owner.get(e.toNode ?? e.to).id;
    if (a !== b) links.push({fromNode:a,toNode:b});
  }
  const width = units.reduce((n,u)=>Math.max(n,box(u).w),0)+72;
  const height = units.reduce((n,u)=>Math.max(n,box(u).h),0)+64;
  const columns = Math.ceil(Math.sqrt(units.length)), positions = new Map(), counts = new Map();
  const rows = mode === "tree" ? yield* forest(units,links) : units.map(n=>({id:n.id,key:n.color || n.type || "text"}));
  const lanes = new Map();
  rows.forEach(({id,key,depth},i)=>{
    let x = i % columns, y = Math.floor(i/columns);
    if (mode === "tree" || mode === "swimlane") {
      if (!lanes.has(key)) lanes.set(key,lanes.size);
      x = depth ?? lanes.get(key);
      y = counts.get(x) || 0;
      counts.set(x,y+1);
    }
    positions.set(id,{x,y});
  });
  if (mode === "force") {
    if (units.length > 200 || links.length > 2000) throw Error("Force layout supports 200 groups/cards and 2,000 links. Try Grid.");
    const points = [...positions.values()];
    for (let tick=0;tick<32;tick++) {
      if (tick && points.length>64 && tick%4===0) yield;
      for (const p of points) { p.dx = 0; p.dy = 0; }
      function push(a,b,spring) {
        const dx=b.x-a.x, dy=b.y-a.y, d=Math.max(0.01,Math.hypot(dx,dy));
        const scale = spring ? 0.11*(d-1.5)/d : -0.14/(d*d*d);
        a.dx += dx*scale; b.dx -= dx*scale;
        a.dy += dy*scale; b.dy -= dy*scale;
      }
      for (let i=0;i<points.length;i++) for (let j=0;j<i;j++) push(points[i],points[j],false);
      for (const e of links) push(positions.get(e.fromNode),positions.get(e.toNode),true);
      for (const p of points) {
        const step = Math.min(1,0.4/Math.hypot(p.dx,p.dy));
        p.x += step*p.dx; p.y += step*p.dy;
      }
    }
    const occupied = new Set();
    for (const p of points) {
      p.x = Math.round(p.x); p.y = Math.round(p.y);
      while (occupied.has(p.x+","+p.y)) p.y++;
      occupied.add(p.x+","+p.y);
    }
  }
  const placed=[];
  let moved=false;
  for (const n of nodes) {
    if (++work%1024===0) yield;
    const unit = owner.get(n.id), p = positions.get(unit.id), u = box(unit), r = box(n);
    const x=64+Math.round(p.x*width)+(r.x-u.x), y=64+Math.round(p.y*height)+(r.y-u.y);
    if (n.x===x && n.y===y) placed.push(n);
    else { moved=true; placed.push({...n,x,y}); }
  }
  return moved ? {...other,edges,nodes:placed} : data;
}

const label = n => n.type === "file" ? "[["+n.file+(n.subpath||"")+"]]" :
  n.type === "group" ? n.label || "" : n.type === "link" ? n.url :
  n.type === "text" ? n.text : [n.title,n.body].filter(Boolean).join("\n");
export function outline(data) { return drain(outlineSteps(data)); }
export function* outlineSteps({nodes = [], edges = []}) {
  const byId = new Map(nodes.map(n=>[n.id,n]));
  const result=[];
  for (const {id,depth} of yield* forest(nodes,edges)) {
    if (result.length && result.length%512===0) yield;
    const text = label(byId.get(id)).replace(/\\/g,"\\\\").replace(/\r/g,"\\r").replace(/\n/g,"\\n");
    const extra = depth > 64 ? " <!--depth:"+depth+"-->" : "";
    result.push("  ".repeat(Math.min(depth,64))+"- "+text+" <!--canvas:"+encodeURIComponent(id).replace(/-/g,"%2D")+"-->"+extra);
  }
  return result.join("\n");
}

// Only top-level fences are boards. Walk the containing fences first so a
// shorter example, a quoted closing run or a YAML string cannot start one.
export function* markdownRows(text) {
  const bom = Number(text.startsWith("\ufeff"));
  let start = bom, fence, yaml = /^---[ \t]*\r?\n/.test(text.slice(bom));
  while (start < text.length) {
    const end = text.indexOf("\n",start);
    const to = end < 0 ? text.length : end;
    const line = text.slice(start,to - Number(text[to-1]==="\r"));
    const at = start;
    start = to+1;
    if (yaml) {
      if (at > bom && /^(?:---|\.\.\.)[ \t]*$/.test(line)) yaml = false;
      continue;
    }
    const m = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (m && m[1].startsWith(fence.run) && !m[2].trim()) {
        yield {...fence,at:[fence.start,to - Number(text[to-1]==="\r")]};
        fence = null;
      }
    } else if (m && !(m[1][0]==="`" && m[2].includes("`"))) {
      fence = {run:m[1],lang:m[2].trim().split(/\s/,1)[0],start:at};
    } else yield {line};
  }
  if (fence) yield {...fence,at:[fence.start,text.length],unclosed:true};
}

export function mergeOutline(raw,text) { return drain(mergeSteps(raw,text)); }
export function* mergeSteps(raw, text) {
  const nodes = [...(raw.nodes || [])], edges = [...(raw.edges || [])], stack = [];
  const index = new Map(nodes.map((n,i)=>[n.id,i])), seen = new Set();
  const used = new Set([...index.keys(), ...edges.map(e=>e.id)]);
  let seq = 0, edited=false;
  function next() {
    while (used.has("outline-"+(++seq))) continue;
    used.add("outline-"+seq);
    return "outline-"+seq;
  }
  let work=0;
  const pairs = new Set();
  for (const edge of edges) {
    if (++work%2048===0) yield;
    pairs.add(JSON.stringify(ends(edge)));
  }
  // Re-running the same original outline should preserve IDs even if the
  // person never pasted our annotated Markdown back into their source.
  const titles = new Map();
  for (const n of nodes) if (/^outline-\d+$/.test(n.id)) {
    const key = label(n);
    if (!titles.has(key)) titles.set(key,[]);
    titles.get(key).push(n.id);
  }
  for (const list of titles.values()) list.reverse();
  for (const {line} of markdownRows(text)) {
    if (++work%512===0) yield;
    if (!line) continue;
    const m = /^([ \t]*)(#{1,6}|[-*+]|\d+[.)])[ \t](.*)$/.exec(line);
    if (!m) continue;
    const marker = / <!--canvas:([^ >]+)-->(?: <!--depth:(\d{1,6})-->)?$/.exec(m[3]);
    const indent = m[1].replace(/\t/g,"    ").length;
    const depth = m[2][0]==="#" ? m[2].length-1 : 6+(marker?.[2] && indent===128 ? 2*Number(marker[2]) : indent);
    const value = marker ? m[3].slice(0,marker.index).replace(/\\([\\nr])/g,(_,c)=>c==="n"?"\n":c==="r"?"\r":c) : m[3].trim();
    const candidates = titles.get(value);
    while (candidates?.length && seen.has(candidates.at(-1))) candidates.pop();
    const id = marker ? decodeURIComponent(marker[1]) : candidates?.pop() || next();
    if (seen.has(id)) throw Error("Duplicate outline ID.");
    seen.add(id);
    const file = /^\[\[([^#\]]+)(#[^\]]*)?\]\]$/.exec(value);
    const original = nodes[index.get(id)];
    if (!original || label(original)!==value) {
      edited=true;
      const n = original ? {...original} : {id,type:file?"file":/^https?:\/\//.test(value)?"link":"text",
        x:64+(nodes.length%4)*300,y:64+Math.floor(nodes.length/4)*200,width:240,height:128};
      if (n.type==="file") {
        if (!file) throw Error("Keep file entries in [[file#section]] syntax.");
        n.file = file[1];
        if (file[2]) n.subpath = file[2]; else delete n.subpath;
      } else if (n.type==="link") n.url = value;
      else if (n.type==="group") n.label = value;
      else if (n.type==="text") n.text = value;
      else { const [title,...rest] = value.split("\n"); n.title=title; n.body=rest.join("\n"); }
      if (original) nodes[index.get(id)] = n;
      else nodes.push(n);
    }
    while (stack.length && stack.at(-1).depth >= depth) stack.pop();
    const parent = stack.at(-1)?.id;
    if (parent && !pairs.has(JSON.stringify([parent,id]))) edges.push({id:next(),fromNode:parent,toNode:id});
    stack.push({id,depth});
  }
  if (!seen.size) throw Error("Select Markdown headings or list items first.");
  return edited || edges.length!==(raw.edges?.length || 0) ? {...raw,nodes,edges} : raw;
}

function xml(value) {
  return String(value).replace(/[\ud800-\udbff][\udc00-\udfff]|[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]/g,s=>s.length===2?s:"�")
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
function ink(value) {
  const color = paint(value);
  return color.startsWith("#") ? color : "#516a88";
}
export function canvasSVG(data) { return drain(svgSteps(data)); }
export function* svgSteps({nodes = [], edges = []}) {
  const boxes = new Map(), cards = [], lines = [], defs = [], arrows = new Map();
  let left=Infinity, top=Infinity, right=-Infinity, bottom=-Infinity;
  if (!nodes.length) { left=top=0; right=320; bottom=180; }
  let count=0;
  for (const n of nodes) {
    if (++count % 512 === 0) yield;
    const r = box(n), {x,y,w,h} = r, color = ink(n.color);
    if ([x,y,w,h].some(v=>Math.abs(v)>Number.MAX_SAFE_INTEGER)) throw Error("Canvas coordinates exceed SVG precision.");
    boxes.set(n.id,r);
    left=Math.min(left,x); top=Math.min(top,y); right=Math.max(right,x+w); bottom=Math.max(bottom,y+h);
    const group = n.type==="group", text = label(n);
    const caption = group && n.background ? text+" · "+n.background : text;
    const rows = caption.split(/\r?\n/,Math.min(4294967295,Math.max(1,Math.floor((h-8)/20))));
    const clip = "card"+cards.length;
    defs.push(`<clipPath id="${clip}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`);
    const spans = rows.map((row,i)=>{
      const bold = /^#{1,6} |^\*\*/.test(row);
      const plain = row.replace(/^#{1,6} /,"").replace(/\*\*([^*]+)\*\*/g,"$1").replace(/\[\[([^\[\]]+)\]\]/g,"$1");
      const max = Math.max(1,Math.floor((w-20)/8));
      const end = max - Number(/[\ud800-\udbff]/.test(plain[max-1]));
      return `<text x="${x+10}" y="${y+21+20*i}" font-weight="${bold?"bold":"normal"}">${xml(plain.length>max?plain.slice(0,end)+"…":plain)}</text>`;
    }).join("");
    cards.push(`<g><title>${xml(caption)}</title><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" stroke="${color}" stroke-width="2" fill="${group?color:"#fff"}" fill-opacity="${group?0.09:1}"/><g clip-path="url(#${clip})">${spans}</g></g>`);
  }
  function marker(color,start) {
    const key = color+start;
    if (!arrows.has(key)) {
      const id = "tip"+arrows.size;
      defs.push(`<marker id="${id}" markerWidth="8" markerHeight="8" refX="${start?0:8}" refY="4" orient="auto"><path fill="${color}" d="${start?"M8 0L0 4L8 8Z":"M0 0L8 4L0 8Z"}"/></marker>`);
      arrows.set(key,id);
    }
    return "url(#"+arrows.get(key)+")";
  }
  for (const e of edges) {
    if (++count % 1024 === 0) yield;
    const [a,b] = ends(e), color = ink(e.color);
    const {d,x,y,controls} = curve(boxes.get(a),boxes.get(b),e);
    // The control hull contains the whole Bézier, including outward ports.
    if (controls) {
      const [c,f,g,h] = controls;
      left=Math.min(left,c,g); top=Math.min(top,f,h);
      right=Math.max(right,c,g); bottom=Math.max(bottom,f,h);
    }
    if (e.label) {
      const half = e.label.length*8;
      left=Math.min(left,x-half); right=Math.max(right,x+half);
    }
    lines.push(`<path d="${d}" stroke="${color}" fill="none" stroke-width="2" marker-start="${e.fromEnd==="arrow"?marker(color,true):"none"}" marker-end="${e.toEnd==="none"?"none":marker(color,false)}"/>`);
    if (e.label) lines.push(`<text x="${x}" y="${y-7}" text-anchor="middle">${xml(e.label)}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="${left-96} ${top-96} ${right-left+192} ${bottom-top+192}" font-family="sans-serif" font-size="14" fill="#20344a"><defs>${defs.join("")}</defs>${lines.join("")}${cards.join("")}</svg>`;
}
