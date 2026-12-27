"use strict";

// A brush gesture is one undo step. Keep its coordinates as well as its result
// so subsequent predictions can replay manual corrections at native resolution.
function paintSegment(mask,width,height,from,to,radius,value) {
  const steps=Math.max(1,Math.ceil(Math.hypot(to.x-from.x,to.y-from.y)/Math.max(1,radius/3)));
  for (let step=0;step<=steps;step++) {
    const cx=Math.round(from.x+(to.x-from.x)*step/steps);
    const cy=Math.round(from.y+(to.y-from.y)*step/steps);
    for (let y=Math.max(0,cy-radius);y<=Math.min(height-1,cy+radius);y++) {
      const dx=Math.floor(Math.sqrt(radius*radius-(y-cy)**2));
      mask.fill(value,y*width+Math.max(0,cx-dx),y*width+Math.min(width,cx+dx+1));
    }
  }
}

function replay(mask,width,height,strokes) {
  for (const {path,radius,value} of strokes) {
    for (let i=0;i<path.length;i++)
      paintSegment(mask,width,height,path[i-1] || path[i],path[i],radius,value);
  }
  return mask;
}

class Editor {
  constructor(canvas,changed,task,message) {
    this.canvas=canvas;
    this.ctx=canvas.getContext("2d");
    this.changed=changed;
    this.task=task;
    this.message=message;
    this.colors=["#25e5ca","#ffbe48","#e374ff","#5f99ff","#ff7190","#97e458"];
    this.tool="include";
    this.hidden=new Set();
    this.cached=new WeakMap();
    this.markers=true;
    this.alpha=0.18;
    this.radius=9;
    this.fit();
    new ResizeObserver(()=>this.repaint()).observe(canvas);
    canvas.addEventListener("wheel",e=>{
      if (!this.frame || this.action) return;
      e.preventDefault();
      this.zoomAt(Math.exp(-0.002*e.deltaY),e.offsetX,e.offsetY);
    },{passive:false});
    canvas.onpointerdown=e=>this.down(e);
    canvas.onpointermove=e=>this.move(e);
    canvas.onpointerleave=()=>{this.hover=null; $("xy").textContent=""; this.repaint();};
    canvas.onpointerup=e=>this.up(e);
    canvas.onpointercancel=()=>this.abort();
    canvas.oncontextmenu=e=>e.preventDefault();
  }

  empty(index,label="Object") {
    return {id:Library.newId(),color:this.colors[index%this.colors.length],
      label,points:[],box:null,strokes:[],mask:new Uint8Array(this.frame.width*this.frame.height)};
  }
  open(frame,objects) {
    this.frame=frame;
    this.hidden.clear();
    this.hover=null;
    this.fit();
    this.reset(objects,objects[0]?.id);
  }
  reset(objects,id) {
    this.objects=objects;
    this.original=objects.find(o=>o.id===id) || this.empty(objects.length);
    this.draft=this.original;
    this.undo=[];
    this.redo=[];
    this.update();
  }
  get dirty() { return this.draft !== this.original; }
  get isNew() { return !this.objects.some(o=>o.id===this.draft.id); }
  get displayed() {
    if (this.isNew) return this.dirty ? [...this.objects,this.draft] : this.objects;
    return this.objects.map(o=>o.id===this.draft.id ? this.draft : o);
  }
  update() {
    this.stats=AnnotationIO.measure(this.draft.mask,this.frame.width,this.frame.height);
    this.repaint();
    this.changed();
  }
  edit(values,coalesce=false) {
    if (!coalesce || !this.undo.length) {
      this.undo.push(this.draft);
      const limit=Math.max(2,Math.min(40,Math.floor(64000000/this.draft.mask.length)));
      if (this.undo.length>limit) this.undo.shift();
    }
    this.redo=[];
    if (values.mask) this.cached.delete(this.draft.mask);
    this.draft={...this.draft,...values};
    this.hidden.delete(this.draft.id);
    this.update();
  }
  step(direction) {
    if (!this[direction].length || this.action) return;
    this[direction==="undo" ? "redo":"undo"].push(this.draft);
    this.cached.delete(this.draft.mask);
    this.draft=this[direction].pop();
    this.update();
  }
  async predict(points,box) {
    if (!box && !points.some(p=>p.label===1)) {
      this.message("Use Include or draw a box before excluding pixels.");
      return;
    }
    await this.task("Segmenting with SAM 2.1…",async()=>{
      const {width,height}=this.frame;
      const mask=await SAM2.predict(this.frame,points,box);
      replay(mask,width,height,this.draft.strokes);
      this.edit({points,box,mask});
      if (!this.stats.area) this.message("No mask yet. Try another point, a box, or the brush.");
    });
  }

  fit() {
    this.zoom=1;
    this.panX=this.panY=0;
    this.repaint();
  }
  layout() {
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    const {width,height}=this.frame;
    const scale=Math.max(.0001,Math.min((w-48)/width,Math.max(h-12,90)/height))*this.zoom;
    const x=(w-width*scale)/2+this.panX,y=(h-height*scale)/2+this.panY;
    return {w,h,scale,x,y};
  }
  zoomAt(factor,x=this.canvas.clientWidth/2,y=this.canvas.clientHeight/2) {
    if (!this.frame || this.action) return;
    const {w,h}=this.layout();
    const next=Math.max(.25,Math.min(24,this.zoom*factor));
    this.panX=(this.panX+w/2-x)*next/this.zoom+x-w/2;
    this.panY=(this.panY+h/2-y)*next/this.zoom+y-h/2;
    this.zoom=next;
    this.repaint();
  }
  cursor() {
    this.canvas.style.cursor=this.action?.type==="pan"?"grabbing":this.space||this.tool==="pan"?"grab":"crosshair";
  }
  position(e,clamp=false) {
    const {x,y,scale}=this.layout();
    const {width,height}=this.frame;
    let i=Math.floor((e.offsetX-x)/scale),j=Math.floor((e.offsetY-y)/scale);
    if (!clamp && (i<0 || j<0 || i>=width || j>=height)) return null;
    return {x:Math.min(width-1,Math.max(0,i)),y:Math.min(height-1,Math.max(0,j))};
  }
  removePoint(e) {
    if (!this.markers || this.hidden.has(this.draft.id)) return;
    const {x,y,scale}=this.layout();
    const index=this.draft.points.findLastIndex(p=>
      Math.hypot(e.offsetX-x-(p.x+.5)*scale,e.offsetY-y-(p.y+.5)*scale)<=11);
    if (index<0) return;
    const points=this.draft.points.filter((_,i)=>i!==index);
    if (this.draft.box || points.some(p=>p.label===1)) this.predict(points,this.draft.box);
    else {
      const {width,height}=this.frame;
      const mask=replay(new Uint8Array(width*height),width,height,this.draft.strokes);
      this.edit({points:[],mask});
    }
  }
  down(e) {
    if (!this.frame || this.action) return;
    if (e.button===2 || e.altKey) return this.removePoint(e);
    if (e.button>1) return;
    const type=this.space || e.button===1 ? "pan":this.tool;
    const at=this.position(e);
    if (!at && type!=="pan") return;
    if (type==="include" || type==="exclude") {
      this.predict([...this.draft.points,{...at,label:type==="include"?1:0}],this.draft.box);
      return;
    }
    this.canvas.setPointerCapture(e.pointerId);
    const action=this.action={type,id:e.pointerId,at,end:at,px:e.clientX,py:e.clientY};
    if (type==="brush" || type==="erase") {
      this.hidden.delete(this.draft.id);
      action.stroke={path:[],radius:this.radius,value:type==="brush"?1:0};
      action.preview={...this.draft,mask:this.draft.mask.slice()};
      this.paint(at);
    }
    this.cursor();
    this.repaint();
  }
  paint(at) {
    const {stroke,preview}=this.action;
    const prev=stroke.path.at(-1);
    if (prev && prev.x===at.x && prev.y===at.y) return;
    paintSegment(preview.mask,this.frame.width,this.frame.height,prev||at,at,stroke.radius,stroke.value);
    stroke.path.push(at);
    this.cached.delete(preview.mask);
  }
  move(e) {
    if (!this.frame) return;
    const a=this.action,pt=this.position(e);
    this.hover=pt;
    $("xy").textContent=pt ? pt.x+", "+pt.y:"";
    if (a && e.pointerId===a.id) {
      if (a.type==="pan") {
        this.panX+=e.clientX-a.px;
        this.panY+=e.clientY-a.py;
        a.px=e.clientX;
        a.py=e.clientY;
      } else {
        a.end=this.position(e,true);
        if (a.stroke) this.paint(a.end);
      }
    }
    if (a || ["brush","erase"].includes(this.tool)) this.repaint();
  }
  up(e) {
    const a=this.action;
    if (!a || a.id!==e.pointerId) return;
    this.move(e);
    this.abort();
    if (a.stroke) this.edit({mask:a.preview.mask,strokes:[...this.draft.strokes,a.stroke]});
    if (a.type==="box") {
      const bounds=this.box(a);
      if (bounds[2]-bounds[0]<3 || bounds[3]-bounds[1]<3) {
        this.message("Drag a box around the object.");
        return;
      }
      this.predict(this.draft.points,bounds);
    }
  }
  box({at,end}) {
    return [Math.min(at.x,end.x), Math.min(at.y,end.y), Math.max(at.x,end.x)+1, Math.max(at.y,end.y)+1];
  }
  abort() {
    this.action=null;
    this.cursor();
    this.repaint();
  }
  repaint() {
    if (this.scheduled) return;
    this.scheduled=requestAnimationFrame(()=>{
      this.scheduled=null;
      if (this.frame) this.draw();
    });
  }

  // Cache the raster for pan/zoom. A brighter inner edge keeps fine shapes legible.
  overlay(obj) {
    const {mask,color}=obj;
    const cached=this.cached.get(mask);
    if (cached && cached.color===color && cached.alpha===this.alpha) return cached.canvas;
    const {width:w,height:h}=this.frame;
    const canvas=cached?.canvas || Library.surface(w,h);
    const ctx=canvas.getContext("2d");
    const pixels=ctx.createImageData(w,h),data=pixels.data;
    const rgb=parseInt(color.slice(1),16);
    const alpha=Math.round(255*this.alpha);
    for (let i=0;i<mask.length;i++) {
      if (!mask[i]) continue;
      const x=i%w;
      const edge=x<2||x>=w-2||!mask[i-1]||!mask[i+1]||!mask[i-w]||!mask[i+w]||
        !mask[i-2]||!mask[i+2]||!mask[i-2*w]||!mask[i+2*w];
      data[i*4]=rgb>>16;
      data[i*4+1]=rgb>>8 & 255;
      data[i*4+2]=rgb & 255;
      data[i*4+3]=edge ? 245 : alpha;
    }
    ctx.putImageData(pixels,0,0);
    this.cached.set(mask,{canvas,color,alpha:this.alpha});
    return canvas;
  }
  draw() {
    const {ctx,canvas,frame,action}=this;
    const {w,h,scale,x,y}=this.layout();
    const ratio=window.devicePixelRatio || 1;
    if (canvas.width!==Math.round(w*ratio) || canvas.height!==Math.round(h*ratio)) {
      canvas.width=Math.round(w*ratio);
      canvas.height=Math.round(h*ratio);
    }
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.imageSmoothingEnabled=scale<3;
    const dest=[x,y,frame.width*scale,frame.height*scale];
    ctx.save();
    ctx.shadowColor="#19254129";
    ctx.shadowBlur=18;
    ctx.shadowOffsetY=4;
    ctx.drawImage(frame.canvas,...dest);
    ctx.restore();
    const objects=[...this.displayed];
    if (action?.preview && !objects.includes(this.draft)) objects.push(this.draft);
    if (this.alpha>0) {
      for (let obj of objects) {
        if (this.hidden.has(obj.id)) continue;
        if (obj===this.draft && action?.preview) obj=action.preview;
        ctx.drawImage(this.overlay(obj),...dest);
      }
    }
    const visible=this.markers && !this.hidden.has(this.draft.id);
    const box=action?.type==="box" ? this.box(action) : visible && this.tool==="box" && this.draft.box;
    if (box) {
      ctx.save();
      ctx.setLineDash([7,4]);
      ctx.strokeStyle="white";
      ctx.lineWidth=1.8;
      ctx.shadowColor="#000";
      ctx.shadowBlur=2;
      ctx.strokeRect(x+box[0]*scale,y+box[1]*scale,(box[2]-box[0])*scale,(box[3]-box[1])*scale);
      ctx.restore();
    }
    if (visible) for (const point of this.draft.points)
      this.mark(x+(point.x+.5)*scale,y+(point.y+.5)*scale,point.label);
    if (this.hover && ["brush","erase"].includes(this.tool) && !this.space) {
      ctx.beginPath();
      ctx.arc(x+(this.hover.x+.5)*scale,y+(this.hover.y+.5)*scale,this.radius*scale,0,Math.PI*2);
      ctx.strokeStyle="#202536";
      ctx.lineWidth=2.6;
      ctx.stroke();
      ctx.strokeStyle="white";
      ctx.lineWidth=1.4;
      ctx.stroke();
    }
    $("zoomLevel").textContent=Math.round(this.zoom*100)+"%";
  }
  mark(x,y,include) {
    const ctx=this.ctx;
    ctx.save();
    ctx.translate(x,y);
    ctx.fillStyle=include?"#00886a":"#dc385a";
    ctx.strokeStyle="white";
    ctx.lineWidth=2;
    ctx.shadowColor="#14243c80";
    ctx.shadowBlur=4;
    ctx.beginPath();
    ctx.arc(0,0,8,0,Math.PI*2);
    ctx.fill();
    ctx.shadowBlur=0;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-3.5,0); ctx.lineTo(3.5,0);
    if (include) {ctx.moveTo(0,-3.5); ctx.lineTo(0,3.5);}
    ctx.stroke();
    ctx.restore();
  }
}
