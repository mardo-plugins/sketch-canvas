// Mardo accepts at most 4 MiB of UTF-8 on the clipboard. In the
// ambiguous size range, count bytes without allocating an encoded copy.
function bytes(text) {
  let total=text.length;
  for (let i=0;i<text.length;i++) {
    const c=text.charCodeAt(i);
    if (c<128) continue;
    if (c<2048) total++;
    else {
      total+=2;
      if (c>=0xd800 && c<=0xdbff && (text.charCodeAt(i+1)&0xfc00)===0xdc00) i++;
    }
  }
  return total;
}

export function copyWriter(mardo) {
  const outputs=new Map(), cap=4194304;
  return async function copy(text,kind,task) {
    if (text.length<=cap && (text.length*3<=cap || bytes(text)<=cap)) {
      if (!await mardo.clipboard({mode:"write",text})) throw Error("Clipboard write refused.");
      return;
    }
    if (!mardo.openUntitled) throw Error("This export exceeds the 4 MiB clipboard limit.");
    const {window}=task;
    const old=outputs.get(kind);
    const state=old && mardo.editorInfo({editor:old.editor});
    if (state && !state.capped && !state.path && state.window===window) {
      const previous=mardo.editor({editor:old.editor});
      if (previous && previous.version===old.version && previous.length===text.length &&
          previous.readText({all:true})===text) {
        if (previous.focus && await previous.focus()) return;
        throw Error("This export is already open in an untitled tab.");
      }
    }
    // Opening a new tab transfers focus. Check both handles before the
    // single edit and never write over text typed during that transfer.
    task.opening=true;
    try {
      const editor=await mardo.openUntitled({window});
      if (task.changed()) return;
      const info=editor && mardo.editorInfo({editor});
      const target=editor && mardo.editor({editor});
      if (!info || info.capped || info.path || info.window!==window || !target || target.length ||
          (!info.focused && !task.sourceFocused()) || !target.edit({range:[0,0],text}))
        throw Error("Export exceeds the clipboard limit. Could not open an empty output tab.");
      outputs.set(kind,{editor,version:target.version});
    } finally { task.opening=false; }
  };
}
