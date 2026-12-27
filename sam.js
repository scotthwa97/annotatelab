"use strict";

// Browser-to-Python transport on the same loopback origin. Only send pixels
// when the active image changes. Another tab may evict the cached embedding.
const SAM2 = (() => {
  let cached;
  async function predict({key,width,height,rgba},points,box=null) {
    if (!box && !points.some(p=>p.label===1)) throw Error("Add an include point or box first.");
    const header=JSON.stringify({key,width,height,points,box})+"\n";
    async function send(withImage) {
      const body=new Blob(withImage?[header,rgba]:[header],{type:"application/octet-stream"});
      try {
        return await fetch("/api/predict",{method:"POST",body});
      } catch {
        throw Error("Open Start AnnotateLab.command and keep its Terminal window open to use SAM 2.");
      }
    }
    let response=await send(cached!==key);
    if (response.status===409) response=await send(true);
    if (!response.ok) throw Error(await response.text());
    const mask=new Uint8Array(await response.arrayBuffer());
    if (mask.length!==width*height) throw Error("Incomplete SAM 2 mask. Try again.");
    cached=key;
    if (!mask.some(Boolean)) throw Error("No mask found. Try a tighter box, or add a point inside the object.");
    return mask;
  }
  return {predict};
})();
