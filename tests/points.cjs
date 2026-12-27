module.exports=async function checkPoints({page,root,path,assert}) {
  await page.goto("about:blank");
  await page.addScriptTag({path:path.join(root,"points.js")});
  await page.addScriptTag({path:path.join(root,"formats.js")});
  const outcome = await page.evaluate(async () => {
    const project = [
      {id:"a",name:"photos/a.png",width:20,height:10,status:"pending",count:0},
      {id:"b",name:"b.png",width:4,height:2,status:"pending",count:0},
      {id:"c",name:"c.png",width:4,height:2,status:"pending",count:1},
      {id:"d",name:"d.png",width:4,height:2,status:"done",count:0},
      {id:"e",name:"e.png",width:4,height:2,status:"skipped",count:0}
    ];
    const before=JSON.stringify(project);
    const simple = PointReader.read('<annotations><image name="a.png"><points points="0,0; 19,9" label="Cell"/></image><image name="b.png" /><image name="c.png"/><image name="d.png"/><image name="e.png"/><image name="elsewhere.png"/></annotations>',project);
    const toExport = [{
      ...project[0],status:'done',
      objects:[
        {id:"a",label:'A & B',mask:new Uint8Array(200).fill(255),points:[{x:9,y:9,label:0},{x:1.25,y:4.5,label:1}]},
        {id:"b",label:'A & B',mask:new Uint8Array(200).fill(255),points:[{x:2,y:5,label:1}]}
      ]
    }, {...project[1],status:'skipped',objects:[]}];
    const bytes=new Uint8Array(await (await AnnotationIO.exportZip(toExport)).arrayBuffer());
    const data = new DataView(bytes.buffer);
    const decode = (a,b)=>new TextDecoder().decode(bytes.subarray(a,b));
    let xml="";
    for(let i=0;data.getUint32(i,true)===0x04034b50;){
      const size=data.getUint32(i+18,true),n=data.getUint16(i+26,true),extra=data.getUint16(i+28,true);
      const name=decode(i+30,i+30+n);
      const start=i+30+n+extra;
      if(name==='annotations.xml')xml=decode(start,start+size);
      i=start+size;
    }
    const roundTrip = PointReader.read(xml,project);
    const duplicate = [...project, {...project[0],name:"more/a.png",id:"a2"}];
    const protectedCases = [
      ["empty","",project],
      ["root","<invalid/>",project],
      ["malformed","<annotations><image></annotations>",project],
      ["doctype","<!DOCTYPE annotations><annotations/>",project],
      ["outside",'<annotations><image name="a.png"><points points="20,1"/></image></annotations>',project],
      ["negative",'<annotations><image name="a.png"><points points="1,1"><attribute name="prompt">exclude</attribute></points></image></annotations>',project],
      ["wrong size",'<annotations><image name="a.png" height="11"/></annotations>',project],
      ["ambiguous name",'<annotations><image name="a.png"/></annotations>',duplicate],
      ["duplicate XML",'<annotations><image name="a.png"/><image name="photos/a.png"/></annotations>',project],
      ["existing work",'<annotations><image name="c.png"/></annotations>',project],
      ["unmatched",'<annotations><image name="unknown.png"/></annotations>',project],
      ["invalid path",'<annotations><image name="../a.png"/></annotations>',project],
      ["malformed coordinate",'<annotations><image name="b.png"><points points=",2"/></image></annotations>',project],
      ["non-point shape",'<annotations><image name="b.png"><box/></image></annotations>',project],
    ];
    const missed=protectedCases.filter(([,xml,collection])=>{
      try {PointReader.read(xml,collection);return true;} catch(e){return !e.message;}
    }).map(([name])=>name);
    const exact=PointReader.read('<annotations><image name="more/a.png"><points points="3,4" /></image></annotations>',duplicate);
    return {simple,roundTrip,missed,exact,unchanged:before===JSON.stringify(project)};
  });
  assert.deepEqual(outcome.simple,{matched:[{id:'a',skipped:false,groups:[{label:'Cell',points:[{x:0,y:0,label:1},{x:19,y:9,label:1}]}]},{id:'b',skipped:true,groups:[]}],ignored:4});
  assert.deepEqual(outcome.roundTrip.matched[0].groups,[{label:"A & B",points:[{x:1.25,y:4.5,label:1},{x:9,y:9,label:0}]},{label:"A & B",points:[{x:2,y:5,label:1}]}]);
  assert.equal(outcome.roundTrip.matched[1].skipped,true);
  assert.equal(outcome.exact.matched[0].id,"a2");
  assert.deepEqual(outcome.missed,[]);
  assert.equal(outcome.unchanged,true);
  console.log("PASS: standalone points, native XML round-trip, existing work, unique paths, typed prompts, 14 invalid/ambiguous cases, no mutations.");

  const manual=await page.evaluate(async()=>{
    const obj={id:"drawn",mask:new Uint8Array(16).fill(1),label:"Drawing",points:[]};
    const images=[{name:"drawn.png",width:4,height:4,status:"done",objects:[obj]},
      {name:"skipped.png",width:4,height:4,status:"skipped",objects:[]}];
    const blob=await AnnotationIO.exportZip(images);
    const contents=await blob.text();
    const xml=contents.slice(contents.indexOf("<?xml"),contents.indexOf("</annotations>")+14);
    return {drawn:xml.includes("drawn.png"),skipped:xml.includes("skipped.png")};
  });
  assert.deepEqual(manual,{drawn:false,skipped:true});
  console.log("PASS: brush-only annotations remain distinct from a skipped frame in point XML.");
};
