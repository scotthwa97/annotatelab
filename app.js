"use strict";

const $ = id => document.getElementById(id);
const make = (tag,text,cls) => {
  const n=document.createElement(tag);
  if (text!==undefined) n.textContent=text;
  if (cls) n.className=cls;
  return n;
};
function button(text,action,cls,graphic) {
  const node=make("button",text,cls);
  if (graphic) node.prepend(icon(graphic));
  node.onclick=action;
  return node;
}
function iconButton(title,graphic,action) {
  const el=button("",action,"icon",graphic);
  el.title=title;
  el.setAttribute("aria-label",title);
  return el;
}
const plural=(n,word)=>n+" "+word+(n===1?"":"s");
let project,working=false,timer,typing=false;
const current=()=>project.images[project.position];
const editor=new Editor($("canvas"),refresh,task,toast);

function toast(text) {
  clearTimeout(timer);
  $("toast").hidden=false;
  $("toast").textContent=text;
  timer=setTimeout(()=>$("toast").hidden=true,4400);
}
const progress=text => $("busy").lastElementChild.textContent=text;

async function task(label,fn) {
  if (working) return;
  working=true;
  document.querySelector("main").inert=true;
  document.querySelector("header").inert=true;
  $("busy").hidden=false;
  progress(label);
  const start=Date.now();
  const wait=setInterval(()=>{
    if (label.includes('SAM 2') && Date.now()-start>=3500) {
      progress('Running SAM 2.1 · '+Math.floor((Date.now()-start)/1000)+'s · First use can take a minute');
    }
  },1000);
  try { return await fn(); }
  catch(e) {
    const msg=e.name==="QuotaExceededError"?"Browser storage is full. Export your saved work and free up space.":e.message;
    dialog("Couldn’t finish",make("p",msg||"Something went wrong."),button("Close",closeDialog,"outline wide"));
  } finally {
    clearInterval(wait);
    $("busy").hidden=true;
    document.querySelector("main").inert=false;
    document.querySelector("header").inert=false;
    working=false;
  }
}

function closeDialog() { $("modal").close(); }
function dialog(title,...parts) {
  $("modalTitle").textContent=title;
  $("modalBody").replaceChildren(...parts);
  if (!$("modal").open) $("modal").showModal();
}
function choice(name,subtitle,graphic,action) {
  const b=button("",()=>{closeDialog(); action();},"choice",graphic);
  const span=make("span",name);
  if (subtitle) span.append(make("small",subtitle));
  b.append(span);
  return b;
}
function confirmAction(title,text,verb,fn) {
  dialog(title,make("p",text),button(verb,()=>{closeDialog();fn();},"solid wide"),
    button("Cancel",closeDialog,"wide"));
}
function protect(fn) {
  if (working || editor.action) return;
  if (!editor.dirty) return fn();
  const actions=[];
  if (editor.stats.area) actions.push(choice("Save and continue","Keep the edited object.","check",
    async()=>{ if (await task("Saving…",()=>commit())) fn(); }));
  actions.push(choice("Discard changes","Return to the last saved version.","undo",()=>{
    cancelEdit();
    fn();
  }));
  dialog("Unsaved changes",make("p","Choose what to do with this object first."),...actions,
    button("Keep editing",closeDialog,"wide"));
}

function renderList(scroll=false) {
  const {images,position}=project;
  const filter=$("search").value.toLowerCase().trim();
  const nodes=[];
  let selected,done=0,skipped=0;
  images.forEach((img,i)=>{
    if (img.status==="done") done++;
    if (img.status==="skipped") skipped++;
    if (!img.name.toLowerCase().includes(filter)) return;
    const b=button("",()=>navigate(i),"image-item "+img.status);
    const thumb=make("img");
    thumb.src=img.thumb;
    thumb.alt="";
    thumb.loading="lazy";
    const description=make("span",undefined,"image-description");
    const name=make("b",img.name,"ellipsis");
    const status=img.count ? plural(img.count,"object") : img.seeds ? "Review points" :
      img.status==="skipped"?"Skipped":"Pending";
    description.append(name,make("small",status));
    b.append(thumb,description,img.status==="pending"?make("span","","pending-mark"):icon(img.status));
    b.title=img.name+" · "+status;
    b.setAttribute("aria-label",b.title);
    if (i===position) {
      b.setAttribute("aria-current","true");
      selected=b;
    }
    nodes.push(b);
  });
  $("imageList").replaceChildren(...(nodes.length ? nodes : [make("p","No matching images.","empty")]));
  if (scroll) selected?.scrollIntoView({block:"nearest",inline:"nearest"});
  $("imageCount").textContent=images.length;
  $("progress").max=images.length;
  $("progress").value=done+skipped;
  $("progressLabel").textContent=(done+skipped)+" / "+images.length;
  $("progressNote").textContent=done+" annotated · "+skipped+" skipped";
  $("previous").disabled=position===0;
  $("next").disabled=position===images.length-1;
  $("position").textContent=(position+1)+" of "+images.length;
  $("finish").lastElementChild.textContent=position===images.length-1?"Save":"Save & next";
  $("title").textContent=project.name;
  const info=current();
  $("filename").textContent=info.name;
  $("dimensions").textContent=info.width+" × "+info.height+" px";
  $("classes").replaceChildren(...project.labels.map(value=>make("option",value)));
}

function renderObjects() {
  const {draft,hidden,displayed,objects}=editor;
  const rows=displayed.map((obj,i)=>{
    const active=obj===draft;
    const row=make("div",undefined,"obj"+(active?" selected":""));
    const select=button("",()=> {
      if (!active) protect(()=>editor.reset(editor.objects,obj.id));
    });
    const swatch=make("span","","swatch");
    swatch.style.backgroundColor=obj.color;
    const title=obj.label.trim()||"Object";
    select.append(swatch,make("span",title+(active && editor.dirty ? " *":""),"ellipsis"));
    select.title="Object "+(i+1)+" · "+title;
    const hide=hidden.has(obj.id);
    const visibility=iconButton((hide?"Show ":"Hide ")+title,hide?"hide":"eye",()=>{
      if (hide) hidden.delete(obj.id); else hidden.add(obj.id);
      editor.repaint();
      renderObjects();
    });
    row.append(select,visibility);
    return row;
  });
  if (editor.isNew && !editor.dirty) rows.push(make("p",objects.length?"Click the next object in the image.":"Click an object to begin.","empty"));
  $("objects").replaceChildren(...rows);
  $("objectCount").textContent=displayed.length;
}

function refresh() {
  const {stats:m,draft,dirty,isNew}=editor;
  renderObjects();
  if ($("label").value!==draft.label) $("label").value=draft.label;
  $("color").value=draft.color;
  $("undo").disabled=!editor.undo.length;
  $("redo").disabled=!editor.redo.length;
  $("remove").disabled=isNew && !dirty;
  $("draftActions").hidden=!dirty && !(isNew && editor.objects.length);
  $("save").disabled=!m.area;
  $("finish").disabled=dirty ? !m.area : !editor.objects.length;
  $("skip").disabled=!!current().count;
  $("skip").title=current().count?"Delete the saved objects before skipping":"Mark this image as skipped";
  const state=$("saveState");
  const reviewing=!!current().seeds;
  state.replaceChildren(icon(dirty?"brush":reviewing?"file":"check"),
    make("span",dirty?"Unsaved edits":reviewing?"Review prompts":Library.persistent()?"Saved locally":"Session only"));
  const fields=[
    ["Area",m.area.toLocaleString("en-US")+" px²"],
    ["Centroid",m.cx.toFixed(1)+", "+m.cy.toFixed(1)],
    ["Bounding box",m.width+" × "+m.height+" px"],
    ["Perimeter",m.perimeter.toLocaleString("en-US")+" px"],
    ["Circularity",m.circularity.toFixed(3)],
    ["Coverage",m.coverage.toFixed(1)+"%"],
  ];
  $("stats").replaceChildren(...fields.flatMap(([name,value])=>[make("dt",name),make("dd",m.area?value:"—")]));
  hint();
}
function hint() {
  const text={
    include:editor.stats?.area ? "Click to include more of the object. Use Exclude to remove unwanted areas.":"Click inside an object to generate its mask. Try Box for a tighter selection.",
    exclude:"Click on unwanted areas to refine the selected object.",
    box:"Drag a rectangle around the object. A new box replaces the previous one.",
    brush:"Drag to add pixels. Brush edits stay in place when you add points.",
    erase:"Drag to remove pixels. Undo reverses one stroke at a time.",
    pan:"Drag the image to move it. Scroll to zoom in or out."
  };
  $("hint").textContent=project && current().seeds ? "Review the imported points. Saving accepts all masks shown for this image." : text[editor.tool];
}
function setTool(tool) {
  if (editor.action) return;
  editor.tool=tool;
  for (const b of document.querySelectorAll("[data-tool]")) b.setAttribute("aria-pressed",String(b.dataset.tool===tool));
  $("brushSettings").hidden=!["brush","erase"].includes(tool);
  editor.cursor();
  editor.repaint();
  hint();
}

// Imported CVAT points are proposals until the user reviews and saves the image.
async function show(p,position=p.position) {
  const img=p.images[position];
  if (!img) return;
  const frame=await Library.frame(img);
  let objects=await Library.objects(img.id);
  if (img.seeds?.length) {
    const proposed=[];
    for (const [i,group] of img.seeds.entries()) {
      progress("Segmenting object "+(i+1)+" of "+img.seeds.length+"…");
      try {
        const mask=await SAM2.predict(frame,group.points);
        if (!mask.some(Boolean)) throw Error("No mask");
        proposed.push({...group,mask,id:Library.newId(),box:null,strokes:[],color:editor.colors[i%editor.colors.length]});
      } catch {
        toast("A prompt needs manual review. Use the brush or add an include point.");
        proposed.push({...group,mask:new Uint8Array(img.width*img.height),id:Library.newId(),box:null,
          strokes:[],color:editor.colors[i%editor.colors.length]});
      }
    }
    objects=proposed;
  }
  if (project?.id!==p.id) $("search").value="";
  project=await Library.save({...p,position});
  $("xy").textContent="";
  typing=false;
  renderList(true);
  editor.open(frame,objects);
  setTool("include");
}

function navigate(position) {
  if (position<0 || position>=project.images.length || position===project.position) return;
  protect(()=>task("Opening image…",()=>show(project,position)));
}

async function persist(objects,status,selected) {
  const images=project.images.slice(),img=current();
  const {seeds,...metadata}=img;
  images[project.position]={...metadata,status,count:objects.length};
  const labels=[...new Set([...project.labels,...objects.map(o=>o.label)])];
  project=await Library.save({...project,images,labels},{masks:[[img.id,objects]]});
  renderList();
  editor.reset(objects,selected);
  typing=false;
  return true;
}
async function commit() {
  const list=editor.displayed.map(o=>({...o,label:o.label.trim()||"Object"}));
  if (!list.length || list.some(o=>!o.mask.some(Boolean)))
    throw Error("Each object needs a mask. Paint the empty object or delete it before saving.");
  return persist(list,"done",editor.isNew && !editor.dirty ? list[0].id : editor.draft.id);
}
function cancelEdit() {
  editor.reset(editor.objects,editor.isNew ? editor.objects[0]?.id : editor.original.id);
  typing=false;
}
function addObject() {
  protect(()=>{
    editor.reset(editor.objects,null);
    setTool("include");
    $("objects").scrollTop=$("objects").scrollHeight;
    $("label").focus();
    $("label").select();
  });
}
function remove() {
  if (editor.isNew) return cancelEdit();
  confirmAction("Delete object?","This removes the selected mask and its prompts from the current image.","Delete object",()=>{
    const list=editor.objects.filter(o=>o.id!==editor.draft.id);
    if (current().seeds && list.length) {
      const images=project.images.slice();
      images[project.position]={...current(),seeds:list.map(({label,points})=>({label,points}))};
      task("Removing proposal…",async()=>{
        project=await Library.save({...project,images});
        renderList();
        editor.reset(list,list[0].id);
      });
    } else task("Deleting…",()=>persist(list,list.length?"done":"pending",list[0]?.id));
  });
}
function finish(skip=false) {
  if (skip && current().count) return;
  if (!skip && $("finish").disabled) return;
  const saveAndAdvance=()=>task("Saving…",async()=>{
    if (skip) await persist([],"skipped",null);
    else await commit();
    const next=project.position+1;
    if (next<project.images.length) await show(project,next);
    else toast(project.images.some(i=>i.status==="pending")?"Saved. Some images are still pending.":"Review complete. Export your annotations when ready.");
  });
  if (skip && (editor.dirty || current().seeds)) {
    confirmAction("Skip image?","Skipping discards the unsaved work on this image.","Discard and skip",saveAndAdvance);
  } else saveAndAdvance();
}

function projectList() {
  protect(()=>task("Reading projects…",async()=>{
    const projects=await Library.projects();
    const rows=projects.map(p=>{
      const row=make("div",undefined,"project-row");
      const n=p.images.filter(im=>im.status!=="pending").length;
      const item=choice(p.name,n+" of "+p.images.length+" reviewed",p.id===project.id?"check":"folder",()=>{
        if (p.id!==project.id) task("Opening project…",()=>show(p));
      });
      row.append(item);
      const del=iconButton("Delete "+p.name,"trash",()=>{
        confirmAction("Delete local project?","This removes “"+p.name+"” and its annotations from this browser. Original files are untouched.","Delete project",()=>{
          task("Deleting…",async()=>{
            await Library.save(p,{remove:true});
            if (p.id===project.id) await show(await Library.init());
            toast("Project deleted.");
          });
        });
      });
      row.append(del);
      return row;
    });
    if (!projects.some(p=>p.demo)) rows.push(choice("Load sample images","Four synthetic pollinator photos.","spark",
      ()=>task("Opening sample…",async()=>show(await Library.demo()))));
    dialog("Projects",make("p",Library.persistent()?"Saved in this window’s browser profile. Export your annotations before clearing site data.":"Browser storage is unavailable. Changes last only until this tab closes."),...rows,
      button("New project",()=>{closeDialog();importDialog();},"solid wide","plus"));
  }));
}

let importOptions;
function importDialog() {
  protect(()=>{
    const text=make("p","Choose PNG, JPEG, WebP, BMP or single-frame grayscale TIFF images. Files stay in this browser.");
    const label=make("label","New project name");
    const input=make("input");
    input.type="text";
    input.maxLength=70;
    input.placeholder="Use folder or image name";
    label.append(input);
    const pick=(source,append=false)=>{
      importOptions={name:input.value.trim(),append};
      $(source).value="";
      $(source).click();
    };
    dialog("Import",text,label,
      choice("Choose images","Select one or more images for a new project.","file",()=>pick("files")),
      choice("Choose folder","Create a project from a folder and its subfolders.","folder",()=>pick("folder")),
      make("h3","Current project"),
      choice("Add images to "+project.name,"Append images without changing existing masks.","plus",()=>pick("files",true)),
      choice("Restore annotation ZIP","Match saved masks to untouched images in this project.","folder",()=>pick("archive")),
      choice("Import CVAT points","Match XML entries to untouched images by filename.","include",()=>pick("xml")));
    input.focus();
  });
}
function loadFiles(event) {
  const files=Array.from(event.target.files);
  if (!files.length) return;
  const fallback=files[0].webkitRelativePath?.split("/")[0] || files[0].name.replace(/\.[^.]+$/,"");
  const name=importOptions.name || fallback+(files.length>1 && !files[0].webkitRelativePath?" + "+(files.length-1):"");
  task("Reading images…",async()=>{
    const result=await Library.importFiles(files,name,importOptions.append?project:null,progress);
    await show(result.project);
    $("search").value="";
    renderList(true);
    if (result.errors.length) dialog("Some images were skipped",make("p",plural(result.errors.length,"file")+" could not be added."),
      ...result.errors.slice(0,5).map(s=>make("p",s)),button("Continue",closeDialog,"solid wide"));
  });
}
function loadXML(e) {
  const file=e.target.files[0];
  if (!file) return;
  task("Reading points…",async()=>{
    if (file.size>25*1024*1024) throw Error("Choose a point XML file smaller than 25 MB.");
    const available=project.images.filter(im=>!im.seeds);
    const {matched,ignored}=PointReader.read(await file.text(),available);
    const groups=new Map(matched.map(m=>[m.id,m]));
    const images=project.images.map(img=>{
      const m=groups.get(img.id);
      if (!m) return img;
      return m.skipped ? {...img,status:"skipped"} : {...img,seeds:m.groups};
    });
    const skipped=matched.filter(m=>m.skipped).length;
    const first=matched.find(m=>!m.skipped)||matched[0];
    const position=images.findIndex(img=>img.id===first.id);
    const msg=(matched.length-skipped)+" images with points, "+skipped+" marked as skipped and "+ignored+" ignored. Review each predicted mask before saving.";
    confirmAction("Import points?",msg,"Import and review",()=>task("Importing…",async()=>{
      $("search").value="";
      await show({...project,images},position);
    }));
  });
}

function loadArchive(e) {
  const file=e.target.files[0];
  if (!file) return;
  task("Checking archive…",async()=>{
    const plan=await Restore.plan(file,project,progress);
    const n=plan.masks.reduce((sum,[,list])=>sum+list.length,0);
    const msg="Restore "+plural(n,"mask")+" and review status for "+plural(plan.masks.length,"image")+
      " in “"+project.name+"”? Files are matched by name and dimensions. Use the original images.";
    confirmAction("Restore annotations?",msg,"Restore annotations",()=>task("Restoring…",async()=>{
      const p=await Library.save(plan.project,{masks:plan.masks});
      $("search").value="";
      await show(p);
    }));
  });
}

function exportDialog() {
  protect(()=>{
    const total=project.images.reduce((sum,im)=>sum+im.count,0);
    const remaining=project.images.filter(im=>im.status==="pending").length;
    const summary=make("p",plural(total,"saved object")+" · "+plural(project.images.length,"image")+
      (remaining?" · "+remaining+" pending":""));
    const ul=make("ul");
    for (const line of ["Full-resolution binary PNG for each mask","CSV of measurements and centered coordinates",
      "CVAT-style XML for point prompts only","JSON manifest with image status, points and boxes"]) ul.append(make("li",line));
    const download=button("Download ZIP",()=>{
      closeDialog();
      task("Preparing export…",async()=>{
        const images=[];
        for (const {id,name,width,height,status,count} of project.images) {
          images.push({name,width,height,status,objects:count?await Library.objects(id):[]});
        }
        const zip=await AnnotationIO.exportZip(images);
        const url=URL.createObjectURL(zip);
        const link=document.createElement("a");
        link.href=url;
        link.download=project.name.replace(/[\\/:*?"<>|]/g,"_")+"-annotations.zip";
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      });
    },"solid wide","download");
    dialog("Export annotations",summary,ul,make("p","Only saved masks are exported. Keep the original images to restore this ZIP, including brush edits, in another project."),download);
  });
}

function help() {
  const keys=make("dl");
  for (const [key,description] of [["I / X","Include / exclude"],["B","Draw box"],["P / E","Brush / eraser"],
    ["Space + drag","Pan"],["Scroll / 0","Zoom / fit"],["⌘ Z / ⌘ ⇧ Z","Undo / redo"],["N","Add object"],
    ["← / →","Previous / next image"],["⌘ S","Save object"],["Enter","Save & next"]]) {
    const dt=make("dt");
    dt.append(make("kbd",key));
    keys.append(dt,make("dd",description));
  }
  dialog("AnnotateLab",make("p","Choose a pending image and click inside an object. Refine with points or draw a box. Right-click a point to remove it. Use Brush and Erase for pixel corrections. Name the object and save it. Use + beside Objects to label another region."),
    make("h3","Keyboard shortcuts"),keys,
    make("h3","Local projects"),make("p","Use the import arrow beside Images to start a project, restore a ZIP or load point XML. Saved projects live in this browser. Export before clearing browser data. The Pollinators demo uses synthetic images."),
    make("h3","Review the masks"),make("p","SAM 2.1 Hiera Large runs locally on your Mac. Its suggestions need visual review. Measurements use original image pixels. Centroids use an upper-left origin. A box prompt is visible with Box selected."),
    button("Got it",closeDialog,"solid wide"));
}

$("close").onclick=closeDialog;
$("help").onclick=help;
$("projects").onclick=projectList;
$("import").onclick=importDialog;
$("files").onchange=$("folder").onchange=loadFiles;
$("xml").onchange=loadXML;
$("archive").onchange=loadArchive;
$("export").onclick=exportDialog;
$("search").oninput=()=>renderList();
$("previous").onclick=()=>navigate(project.position-1);
$("next").onclick=()=>navigate(project.position+1);
$("finish").onclick=()=>finish();
$("skip").onclick=()=>finish(true);
$("add").onclick=addObject;
$("remove").onclick=remove;
$("cancel").onclick=cancelEdit;
$("save").onclick=()=>task("Saving…",async()=>{await commit();toast("Object saved.");});
$("label").oninput=e=>{
  editor.edit({label:e.target.value},typing);
  typing=true;
};
$("label").onblur=()=>{typing=false;};
$("color").oninput=e=>editor.edit({color:e.target.value},typing);
$("color").onchange=()=>{typing=false;};
$("opacity").oninput=e=>{
  $("opacityValue").textContent=e.target.value+"%";
  editor.alpha=Number(e.target.value)/100;
  editor.repaint();
};
$("markers").onchange=e=>{editor.markers=e.target.checked;editor.repaint();};
$("size").oninput=e=>{
  editor.radius=Number(e.target.value);
  $("sizeValue").textContent=editor.radius+" px";
  editor.repaint();
};
for (const b of document.querySelectorAll("[data-tool]")) b.onclick=()=>setTool(b.dataset.tool);
$("undo").onclick=()=>editor.step("undo");
$("redo").onclick=()=>editor.step("redo");
$("plus").onclick=()=>editor.zoomAt(1.25);
$("minus").onclick=()=>editor.zoomAt(.8);
$("fit").onclick=$("zoomLevel").onclick=()=>editor.fit();

window.addEventListener("keydown",e=>{
  if (working || !project || $("modal").open) return;
  const key=e.key.toLowerCase();
  const mod=e.metaKey||e.ctrlKey;
  if (mod && key==="s") {
    e.preventDefault();
    if (!editor.action && !$("save").disabled) $("save").click();
    return;
  }
  if (e.target.tagName==="INPUT") {
    if (key==="enter" || key==="escape") e.target.blur();
    return;
  }
  if (key==="escape" && editor.action) editor.abort();
  if (editor.action) return;
  if (mod && key==="z") {e.preventDefault();editor.step(e.shiftKey?"redo":"undo");return;}
  if (mod || e.altKey) return;
  const tools={i:"include",x:"exclude",b:"box",p:"brush",e:"erase",h:"pan"};
  if (tools[key]) setTool(tools[key]);
  if (key==="n") addObject();
  if (key==="0") editor.fit();
  if (key==="arrowleft") navigate(project.position-1);
  if (key==="arrowright") navigate(project.position+1);
  if (key==="enter" && e.target.tagName!=="BUTTON") {e.preventDefault();finish();}
  if (key===" ") {e.preventDefault();editor.space=true;editor.cursor();}
});
const releasePan=()=>{editor.space=false;editor.cursor();};
window.addEventListener("keyup",e=>{if(e.key===" ") releasePan();});
window.addEventListener("blur",releasePan);
window.addEventListener("beforeunload",e=>{
  if (editor.dirty || (project && !Library.persistent())) {
    e.preventDefault();
    e.returnValue=true;
  }
});
if (location.protocol==="file:") {
  dialog("Start AnnotateLab",make("p","Double-click Start AnnotateLab.command in this folder. That starts SAM 2.1 on your Mac and opens the editor in Chrome."),button("Open running app",()=>location.href="http://127.0.0.1:8791/","solid wide"));
} else task("Opening project…",async()=>{
  await show(await Library.init());
  if (!Library.persistent()) toast("Browser storage unavailable. Export before closing this tab.");
});
