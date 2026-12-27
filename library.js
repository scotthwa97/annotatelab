"use strict";

// Local project data. Only the active image needs to be decoded at full resolution.
const Library = (() => {
  const memory = {projects:new Map(), frames:new Map(), masks:new Map()};
  const last = "annotatelab.active.v1";
  const newId = () => crypto.randomUUID();
  let db;

  async function init() {
    try {
      db = await new Promise((resolve,reject) => {
        const request = indexedDB.open("AnnotateLab-v1",1);
        request.onupgradeneeded = () => {
          for (const name of Object.keys(memory)) request.result.createObjectStore(name);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } catch { db = null; }
    const all = await projects();
    if (!all.length) return demo();
    let id;
    try { id = localStorage.getItem(last); } catch {}
    return all.find(p => p.id === id) || all[0];
  }

  function read(store,key) {
    if (!db) return Promise.resolve(structuredClone(key ? memory[store].get(key) : [...memory[store].values()]));
    return new Promise((resolve,reject) => {
      const table = db.transaction(store).objectStore(store);
      const request = key ? table.get(key) : table.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function projects() {
    return (await read("projects")).sort((a,b) => b.updated - a.updated);
  }

  // Metadata and masks must commit together, including under quota pressure.
  async function save(project, {frames=[],masks=[],remove=false}={}) {
    const revision = (project.revision || 0)+1;
    const value = {...project, revision, updated:Date.now()};
    function write(table) {
      if (remove) {
        table("projects").delete(project.id);
        for (const image of project.images) {
          table("frames").delete(image.id);
          table("masks").delete(image.id);
        }
        return;
      }
      table("projects").put(value,project.id);
      for (const [id,blob] of frames) table("frames").put(blob,id);
      for (const [id,list] of masks) table("masks").put(list,id);
    }
    if (!db) {
      write(name => ({
        put:(v,k) => memory[name].set(k,structuredClone(v)),
        delete:k => memory[name].delete(k),
      }));
    } else {
      await new Promise((resolve,reject) => {
        const tx = db.transaction(Object.keys(memory),"readwrite");
        const current = tx.objectStore("projects").get(project.id);
        current.onsuccess = () => {
          if (current.result?.revision !== project.revision) {
            reject(Error("Another window changed this project. Reload to use the latest saved version."));
            tx.abort();
            return;
          }
          try { write(name => tx.objectStore(name)); }
          catch(e) { reject(e); tx.abort(); }
        };
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || Error("Could not save locally. Check browser storage."));
      });
    }
    if (!remove) {
      Object.assign(project,value);
      try { localStorage.setItem(last,project.id); } catch {}
    }
    return project;
  }

  function checkSize(w,h) {
    if (!w || !h || w*h > 16_777_216 || Math.max(w,h)>16384)
      throw Error("Use an image up to 16 megapixels and 16,384 pixels per side.");
  }
  // Grayscale TIFF reader adapted from Blotflow's images.js.
  async function inflate(bytes, size) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
    const raw = new Uint8Array(size);
    let offset = 0;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (offset + value.length > size) { await reader.cancel(); throw Error("Image data exceeds the declared dimensions."); }
      raw.set(value, offset); offset += value.length;
    }
    if (offset !== size) throw Error("Image data is incomplete.");
    return raw;
  }

  async function grayscaleTIFF(bytes, v) {
    const le = bytes[0] === 73;
    const u16 = i => v.getUint16(i,le), u32 = i => v.getUint32(i,le);
    if (u16(2) !== 42) throw Error("Save BigTIFF as a standard grayscale TIFF or PNG.");
    const start = u32(4), entries = u16(start), tags = new Map();
    if (u32(start + 2 + entries*12) !== 0) throw Error("Select one frame from the TIFF stack.");
    for (let n = 0; n < entries; n++) {
      const i = start + 2 + n*12, type = u16(i+2), count = u32(i+4);
      const size = ({1:1,3:2,4:4})[type];
      if (!size) continue;
      const offset = count*size > 4 ? u32(i+8) : i+8;
      if (offset + count*size > bytes.length) throw Error("Invalid TIFF tag.");
      tags.set(u16(i), {type, count, offset, size});
    }
    const entry = (tag, fallback, j=0) => {
      const t = tags.get(tag);
      if (!t) return fallback;
      if (j >= t.count) throw Error("TIFF is missing a strip.");
      const offset = t.offset + j*t.size;
      return t.type === 1 ? bytes[offset] : t.type === 3 ? u16(offset) : u32(offset);
    };
    const w = entry(256,0), h = entry(257,0);
    checkSize(w,h);
    const bits = entry(258,1), photo = entry(262,1), method = entry(259,1);
    const predictor = entry(317,1), stripHeight = entry(278,h);
    if (![8,16].includes(bits) || entry(277,1)!==1 || ![0,1].includes(photo) ||
        entry(339,1)!==1 || ![1,8,32946].includes(method) || ![1,2].includes(predictor) ||
        entry(274,1)!==1 || !tags.has(273) || !tags.has(279) || stripHeight<1)
      throw Error("Use a single upright grayscale TIFF (8/16-bit, strips, uncompressed or Deflate), or export a grayscale PNG.");
    const data = new Uint16Array(w*h), maximum = 2**bits-1;
    for (let y=0, strip=0; y<h; y+=stripHeight, strip++) {
      const pixels = w*Math.min(h-y,stripHeight), nbytes = pixels * (bits/8);
      const offset = entry(273,0,strip), length = entry(279,0,strip);
      if (offset + length > bytes.length) throw Error("TIFF strip exceeds the file size.");
      let raw = bytes.subarray(offset,offset+length);
      if (method !== 1) raw = await inflate(raw,nbytes);
      if (raw.length < nbytes) throw Error("Incomplete TIFF strip.");
      const view = new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
      let last = 0;
      for (let i=0; i<pixels; i++) {
        const sample = bits === 8 ? raw[i] : view.getUint16(i*2,le);
        last = predictor === 2 && i%w ? (last + sample) & maximum : sample;
        data[y*w+i] = photo === 0 ? maximum-last : last;
      }
    }
    return {width:w,height:h,data};
  }


  function surface(width,height) {
    const canvas = document.createElement("canvas");
    canvas.width=width;
    canvas.height=height;
    return canvas;
  }

  function png(canvas) {
    return new Promise((resolve,reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(Error("Unable to render image.")), "image/png"));
  }

  async function converted(file) {
    if (file.size>64*1024*1024) throw Error("File larger than 64 MB.");
    if (!/\.tiff?$/i.test(file.name)) return new Blob([await file.arrayBuffer()], {type:file.type});
    const bytes = new Uint8Array(await file.arrayBuffer());
    const {width,height,data} = await grayscaleTIFF(bytes,new DataView(bytes.buffer));
    let min=65535,max=0;
    for (const value of data) { min=Math.min(value,min); max=Math.max(value,max); }
    const ctx=surface(width,height).getContext("2d");
    const raster=ctx.createImageData(width,height);
    for (let i=0;i<data.length;i++) {
      const tone=(data[i]-min)*255/(max-min||1);
      raster.data[4*i]=raster.data[4*i+1]=raster.data[4*i+2]=tone;
      raster.data[4*i+3]=255;
    }
    ctx.putImageData(raster,0,0);
    return png(ctx.canvas);
  }

  async function describe(name,blob) {
    const decoded=await createImageBitmap(blob);
    try {
      const {width,height}=decoded;
      checkSize(width,height);
      const scale=120/Math.max(width,height);
      const canvas=surface(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
      canvas.getContext("2d").drawImage(decoded,0,0,canvas.width,canvas.height);
      return {id:newId(),name,width,height,status:"pending",count:0,thumb:canvas.toDataURL("image/jpeg",0.8)};
    } finally { decoded.close(); }
  }

  function fresh(name) {
    return {id:newId(),name,position:0,images:[],labels:[]};
  }

  async function demo() {
    const project=fresh("Pollinators"), frames=[];
    const photo=new Image();
    photo.src=SAMPLE_IMAGE;
    await photo.decode();
    const names=["Monarch","Blue morpho","Swallowtail","Bumblebee"];
    for (const [i,name] of names.entries()) {
      const canvas=surface(760,504);
      canvas.getContext("2d").drawImage(photo,4+(i%2)*768,4+Math.floor(i/2)*512,760,504,0,0,760,504);
      const blob=await png(canvas);
      const item=await describe(name+".png",blob);
      project.images.push(item);
      frames.push([item.id,blob]);
    }
    const first=project.images[0], mask=new Uint8Array(first.width*first.height);
    const {runs,points,box}=SAMPLE_MASK;
    for (let k=0;k<runs.length;k+=2) mask.fill(1,runs[k],runs[k]+runs[k+1]);
    const sample={id:newId(),label:"Butterfly",color:"#25e5ca",mask,points,box,strokes:[]};
    project.demo=true;
    project.labels=["Butterfly","Bee","Flower"];
    first.status="done";
    first.count=1;
    return save(project,{frames,masks:[[first.id,[sample]]]});
  }

  async function importFiles(files,name,existing,progress) {
    const project=existing ? {...existing,images:[...existing.images]} : fresh(name);
    const seen=new Set(project.images.map(item => item.name));
    const relative=f => f.webkitRelativePath?.replace(/^[^/]+\//,"") || f.name;
    const sorted=files.filter(f => /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(f.name) && !f.name.startsWith("._"))
      .sort((a,b) => relative(a).localeCompare(relative(b),undefined,{numeric:true,sensitivity:"base"}));
    const frames=[],errors=[];
    project.position=project.images.length;
    for (const [i,file] of sorted.entries()) {
      const filename=relative(file);
      progress("Reading image "+(i+1)+" of "+sorted.length+"…");
      try {
        if (seen.has(filename)) throw Error("Duplicate filename.");
        const blob=await converted(file);
        const item=await describe(filename,blob);
        frames.push([item.id,blob]);
        project.images.push(item);
        seen.add(filename);
      } catch(e) { errors.push(filename+" – "+e.message); }
    }
    if (!frames.length) throw Error(errors[0] || "Choose PNG, JPEG, WebP, BMP or grayscale TIFF files.");
    await save(project,{frames});
    return {project,errors};
  }

  async function frame(info) {
    const source=await createImageBitmap(await read("frames",info.id));
    const {width,height}=source;
    const ctx=surface(width,height).getContext("2d");
    ctx.fillStyle="#fff";
    ctx.fillRect(0,0,width,height);
    ctx.drawImage(source,0,0);
    source.close();
    return {key:info.id,width,height,canvas:ctx.canvas,rgba:ctx.getImageData(0,0,width,height).data};
  }

  return {init,projects,frame,save,demo,importFiles,surface, newId,
    objects:async id => (await read("masks",id)) || [], persistent:() => !!db};
})();
