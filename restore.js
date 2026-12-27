"use strict";

// Read the stored entries written by AnnotationIO, in memory only. This is
// intentionally limited to our own export format. No archive paths touch disk.
const Restore = (() => {
  function check(condition) {
    if (!condition) throw Error("Invalid or damaged AnnotateLab export. Choose an original ZIP from Export.");
  }
  async function entries(file) {
    const files=new Map(), decode=new TextDecoder();
    check(file.size>=22);
    const end=new DataView(await file.slice(-22).arrayBuffer());
    check(end.getUint32(0,true)===0x06054b50);
    const total=end.getUint16(10,true),limit=end.getUint32(16,true);
    check(limit+end.getUint32(12,true)+22===file.size);
    let offset=0;
    for (let i=0;i<total;i++) {
      check(offset+30<=limit);
      const header=new DataView(await file.slice(offset,offset+30).arrayBuffer());
      check(header.getUint32(0,true)===0x04034b50 && header.getUint16(8,true)===0);
      const size=header.getUint32(18,true),length=header.getUint16(26,true);
      const start=offset+30+length;
      check(header.getUint16(28,true)===0 && start+size<=limit && size===header.getUint32(22,true));
      const name=decode.decode(await file.slice(offset+30,start).arrayBuffer());
      check(!files.has(name));
      files.set(name,{blob:file.slice(start,start+size),crc:header.getUint32(14,true)});
      offset=start+size;
    }
    check(offset===limit);
    return async name=>{
      const item=files.get(name);
      check(item && item.blob.size<128*1024*1024);
      const data=new Uint8Array(await item.blob.arrayBuffer());
      check(AnnotationIO.crc32(data)===item.crc);
      return data;
    };
  }

  async function readObject(object,image,read) {
    const {id,label,color,box,points,strokes=[]}=object;
    const {width:w,height:h}=image;
    const inside=({x,y})=>Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&x<w&&y>=0&&y<h;
    check(typeof id==="string" && id && typeof label==="string" && label.trim().length>0);
    check(Array.isArray(points) && points.every(p=>inside(p) && [0,1].includes(p.label)));
    check(box===null || (Array.isArray(box) && box.length===4 && box.every(Number.isFinite) &&
      box[0]>=0 && box[0]<box[2] && box[2]<=w && box[1]>=0 && box[1]<box[3] && box[3]<=h));
    check(Array.isArray(strokes) && strokes.every(s=>[0,1].includes(s.value) &&
      Number.isInteger(s.radius) && s.radius>0 && s.radius<=60 && Array.isArray(s.path) &&
      s.path.every(p=>inside(p) && Number.isInteger(p.x) && Number.isInteger(p.y))));
    const png=await read(object.mask);
    const header=new DataView(png.buffer);
    check(png.length>33 && header.getUint32(0)===0x89504e47 && header.getUint32(4)===0x0d0a1a0a &&
      header.getUint32(16)===w && header.getUint32(20)===h && png[24]===8 && png[25]===0);
    const bitmap=await createImageBitmap(new Blob([png],{type:"image/png"}));
    const ctx=Library.surface(w,h).getContext("2d");
    ctx.drawImage(bitmap,0,0);
    bitmap.close();
    const pixels=ctx.getImageData(0,0,w,h).data;
    const mask=new Uint8Array(w*h);
    let area=0;
    for (let i=0;i<mask.length;i++) {
      const p=pixels[i*4];
      check(p===0 || p===255);
      mask[i]=p===255;
      area+=mask[i];
    }
    check(area>0 && area===object.measurements.area);
    return {id,label,points,box,strokes,mask,color:/^#[0-9a-f]{6}$/i.test(color)?color:"#25e5ca"};
  }

  async function plan(file,project,progress) {
    const read=await entries(file);
    const meta=JSON.parse(new TextDecoder().decode(await read("manifest.json")));
    check(meta.version===1 && Array.isArray(meta.images));
    const byName=new Map(meta.images.map(img=>[img.name,img]));
    check(byName.size===meta.images.length);
    const masks=[],images=project.images.slice(),labels=new Set(project.labels);
    for (const [i,img] of images.entries()) {
      const saved=byName.get(img.name);
      if (!saved || saved.status==="pending" || img.count || img.status!=="pending" || img.seeds) continue;
      if (saved.width!==img.width || saved.height!==img.height)
        throw Error(img.name+" has different dimensions. Open the original images to restore.");
      check(Array.isArray(saved.objects) && (saved.objects.length ? saved.status==="done":saved.status==="skipped"));
      progress("Checking masks for image "+(i+1)+"…");
      const list=[];
      for (const obj of saved.objects) {
        const restored=await readObject(obj,img,read);
        check(!list.some(o=>o.id===restored.id));
        list.push(restored);
        labels.add(restored.label);
      }
      masks.push([img.id,list]);
      images[i]={...img,status:saved.status,count:list.length};
    }
    if (!masks.length) throw Error("No untouched images match this ZIP. Load the original images into a new project, then restore.");
    const position=images.findIndex(img=>img.id===masks[0][0]);
    return {project:{...project,images,labels:[...labels],position},masks};
  }
  return {plan};
})();
