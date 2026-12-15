/* STEP Watermark engine for Toolbox ni Irish.
   Works on the text of an ISO 10303-21 (STEP) file. No network, no dependencies.
   - Hidden watermark: copyright text added to the file header, a comment, and a named property on the first product.
   - Visible watermark: raised text built from small solid blocks, placed on one side of the model.
   Exposes STEPWM.apply(text, options) and STEPWM.inspect(text). */
(function(root){
'use strict';
var FONT={A:'01110,10001,10001,11111,10001,10001,10001',B:'11110,10001,10001,11110,10001,10001,11110',C:'01110,10001,10000,10000,10000,10001,01110',D:'11110,10001,10001,10001,10001,10001,11110',E:'11111,10000,10000,11110,10000,10000,11111',F:'11111,10000,10000,11110,10000,10000,10000',G:'01110,10001,10000,10111,10001,10001,01111',H:'10001,10001,10001,11111,10001,10001,10001',I:'01110,00100,00100,00100,00100,00100,01110',J:'00111,00010,00010,00010,00010,10010,01100',K:'10001,10010,10100,11000,10100,10010,10001',L:'10000,10000,10000,10000,10000,10000,11111',M:'10001,11011,10101,10101,10001,10001,10001',N:'10001,11001,10101,10011,10001,10001,10001',O:'01110,10001,10001,10001,10001,10001,01110',P:'11110,10001,10001,11110,10000,10000,10000',Q:'01110,10001,10001,10001,10101,10010,01101',R:'11110,10001,10001,11110,10100,10010,10001',S:'01111,10000,10000,01110,00001,00001,11110',T:'11111,00100,00100,00100,00100,00100,00100',U:'10001,10001,10001,10001,10001,10001,01110',V:'10001,10001,10001,10001,10001,01010,00100',W:'10001,10001,10001,10101,10101,10101,01010',X:'10001,10001,01010,00100,01010,10001,10001',Y:'10001,10001,01010,00100,00100,00100,00100',Z:'11111,00001,00010,00100,01000,10000,11111',
'0':'01110,10001,10011,10101,11001,10001,01110','1':'00100,01100,00100,00100,00100,00100,01110','2':'01110,10001,00001,00010,00100,01000,11111','3':'11110,00001,00001,01110,00001,00001,11110','4':'00010,00110,01010,10010,11111,00010,00010','5':'11111,10000,11110,00001,00001,10001,01110','6':'00110,01000,10000,11110,10001,10001,01110','7':'11111,00001,00010,00100,01000,01000,01000','8':'01110,10001,10001,01110,10001,10001,01110','9':'01110,10001,10001,01111,00001,00010,01100',
' ':'00000,00000,00000,00000,00000,00000,00000','.':'00000,00000,00000,00000,00000,01100,01100','-':'00000,00000,00000,11111,00000,00000,00000','_':'00000,00000,00000,00000,00000,00000,11111',':':'00000,01100,01100,00000,01100,01100,00000','/':'00001,00010,00010,00100,01000,01000,10000','(':'00010,00100,01000,01000,01000,00100,00010',')':'01000,00100,00010,00010,00010,00100,01000','@':'01110,10001,10111,10101,10111,10000,01110','&':'01100,10010,10100,01000,10101,10010,01101',',':'00000,00000,00000,00000,01100,00100,01000','+':'00000,00100,00100,11111,00100,00100,00000','#':'01010,01010,11111,01010,11111,01010,01010','!':'00100,00100,00100,00100,00100,00000,00100','?':'01110,10001,00001,00010,00100,00000,00100'};
function fail(m){var e=new Error(m);e.friendly=true;throw e}
/* P21 string encoding: quotes doubled, backslash doubled, non-ASCII as \X2\hhhh\X0\ */
function enc(s){var o='';s=String(s).replace(/[\r\n\t]+/g,' ');for(var i=0;i<s.length;){var cp=s.codePointAt(i),ch=String.fromCodePoint(cp);i+=ch.length;
 if(ch==="'")o+="''";else if(ch==='\\')o+='\\\\';else if(cp>=32&&cp<=126)o+=ch;else if(cp>0xFFFF)o+='\\X4\\'+cp.toString(16).toUpperCase().padStart(8,'0')+'\\X0\\';else o+='\\X2\\'+cp.toString(16).toUpperCase().padStart(4,'0')+'\\X0\\'}return o}
function fmt(x){var s=String(+(+x).toPrecision(10));if(/e/i.test(s)){s=s.replace(/e/i,'E').replace('E+','E');var p=s.split('E');if(p[0].indexOf('.')<0)p[0]+='.';s=p.join('E')}else if(s.indexOf('.')<0)s+='.';return s}
/* split a STEP file into header text, data text, and the pieces around them */
function sections(text){
 var hs=/HEADER\s*;/i.exec(text);if(!hs)fail('This does not look like a STEP file (no HEADER section found).');
 var he=/ENDSEC\s*;/i.exec(text.slice(hs.index+hs[0].length));if(!he)fail('The STEP file header is not closed (ENDSEC missing).');
 var hdrStart=hs.index+hs[0].length,hdrEnd=hdrStart+he.index;
 var ds=/\bDATA\s*;/i.exec(text.slice(hdrEnd));if(!ds)fail('No DATA section found in this STEP file.');
 var dataStart=hdrEnd+ds.index+ds[0].length;
 var last=text.toUpperCase().lastIndexOf('ENDSEC');if(last<dataStart)fail('The DATA section is not closed (ENDSEC missing).');
 return{pre:text.slice(0,hdrStart),header:text.slice(hdrStart,hdrEnd),mid:text.slice(hdrEnd,dataStart),data:text.slice(dataStart,last),post:text.slice(last)}}
/* entity index: id -> text (statement without trailing ;) */
function index(data){
 var map=new Map(),pos=0,n=data.length,maxId=0;
 while(pos<n){
  var semi=pos-1,cnt;
  for(;;){semi=data.indexOf(';',semi+1);if(semi<0)break;var seg=data.slice(pos,semi);cnt=0;for(var k=0;k<seg.length;k++)if(seg.charCodeAt(k)===39)cnt++;if(cnt%2===0)break}
  if(semi<0)break;
  var stmt=data.slice(pos,semi),m=/^\s*(?:\/\*[\s\S]*?\*\/\s*)*#(\d+)\s*=/.exec(stmt);
  if(m){var id=+m[1];map.set(id,stmt.slice(m[0].length).trim());if(id>maxId)maxId=id}
  pos=semi+1}
 return{map:map,maxId:maxId}}
function nameOf(t){var m=/^([A-Za-z0-9_]+)\s*\(/.exec(t);return m?m[1].toUpperCase():(t.charAt(0)==='('?'COMPLEX':'')}
function refs(t){var out=[],s=t.replace(/'(?:[^']|'')*'/g,''),re=/#(\d+)/g,m;while((m=re.exec(s)))out.push(+m[1]);return out}
function splitArgs(s){var out=[],d=0,q=false,cur='';for(var i=0;i<s.length;i++){var c=s[i];if(c==="'"){q=!q;cur+=c;continue}if(!q){if(c==='(')d++;else if(c===')')d--;else if(c===','&&d===0){out.push(cur);cur='';continue}}cur+=c}out.push(cur);return out}
function entityCall(text,name){var re=new RegExp('\\b'+name+'\\s*\\(','i'),m=re.exec(text);if(!m)return null;var s=m.index+m[0].length,d=1,q=false,i=s;for(;i<text.length&&d>0;i++){var c=text[i];if(c==="'"){q=!q;continue}if(q)continue;if(c==='(')d++;else if(c===')')d--}
 return{start:m.index,open:s,close:i-1,args:splitArgs(text.slice(s,i-1)),end:i}}
function addToList(arg,str){var a=arg.trim();if(/^\(\s*\$?\s*\)$/.test(a)||a==='$'||a==='')return"('"+str+"')";if(a[0]==='('&&a[a.length-1]===')')return a.slice(0,-1)+",'"+str+"')";return"("+a+",'"+str+"')"}
function addToText(arg,str){var a=arg.trim();if(a===''||a==='$'||a==="''")return"'"+str+"'";if(a[0]==="'"&&a[a.length-1]==="'")return a.slice(0,-1)+' | '+str+"'";return"'"+str+"'"}
function editHeader(h,owner){
 var notes=[],e=enc(owner);
 var fd=entityCall(h,'FILE_DESCRIPTION');
 if(fd&&fd.args.length>=1){fd.args[0]=addToList(fd.args[0],'Copyright: '+e);h=h.slice(0,fd.open)+fd.args.join(',')+h.slice(fd.close);notes.push('File description')}
 var fn=entityCall(h,'FILE_NAME');
 if(fn&&fn.args.length>=7){fn.args[3]=addToList(fn.args[3],e);fn.args[6]=addToText(fn.args[6],'Copyright: '+e);h=h.slice(0,fn.open)+fn.args.join(',')+h.slice(fn.close);notes.push('File name (organization and authorization)')}
 return{header:h,fields:notes}}
/* ---- boxes as B-rep solids ---- */
function boxes(startId,list,dirs){
 var id=startId,out=[],solids=[];
 function N(){return id++}
 var D={};['+x','-x','+y','-y','+z','-z'].forEach(function(k){var v={'+x':[1,0,0],'-x':[-1,0,0],'+y':[0,1,0],'-y':[0,-1,0],'+z':[0,0,1],'-z':[0,0,-1]}[k];D[k]=dirs[k]})
 var FACES=[[[1,3,7,5],'+x','+y'],[[0,4,6,2],'-x','+z'],[[2,6,7,3],'+y','+z'],[[0,1,5,4],'-y','+x'],[[4,5,7,6],'+z','+x'],[[0,2,3,1],'-z','+y']];
 list.forEach(function(b){
  var mn=b[0],mx=b[1],P=[],V=[];
  for(var i=0;i<8;i++){var p=N();out.push('#'+p+"=CARTESIAN_POINT('',("+fmt(i&1?mx[0]:mn[0])+','+fmt(i&2?mx[1]:mn[1])+','+fmt(i&4?mx[2]:mn[2])+'));');P.push(p);var v=N();out.push('#'+v+"=VERTEX_POINT('',#"+p+');');V.push(v)}
  var E={},len=[mx[0]-mn[0],mx[1]-mn[1],mx[2]-mn[2]],ax=['+x','+y','+z'];
  [1,2,4].forEach(function(bit,bi){for(var a=0;a<8;a++){if(a&bit)continue;var bb=a|bit,vec=N(),line=N(),ec=N();out.push('#'+vec+"=VECTOR('',#"+D[ax[bi]]+','+fmt(len[bi])+');');out.push('#'+line+"=LINE('',#"+P[a]+',#'+vec+');');out.push('#'+ec+"=EDGE_CURVE('',#"+V[a]+',#'+V[bb]+',#'+line+',.T.);');E[a+','+bb]=ec}});
  var faceIds=[];
  FACES.forEach(function(f){var vs=f[0],oes=[];for(var k=0;k<4;k++){var u=vs[k],w=vs[(k+1)%4],fw=u<w,key=fw?u+','+w:w+','+u,oe=N();out.push('#'+oe+"=ORIENTED_EDGE('',*,*,#"+E[key]+(fw?',.T.);':',.F.);'));oes.push(oe)}
   var lp=N(),fb=N(),ap=N(),pl=N(),af=N();
   out.push('#'+lp+"=EDGE_LOOP('',("+oes.map(function(x){return'#'+x}).join(',')+'));');out.push('#'+fb+"=FACE_OUTER_BOUND('',#"+lp+',.T.);');
   out.push('#'+ap+"=AXIS2_PLACEMENT_3D('',#"+P[vs[0]]+',#'+D[f[1]]+',#'+D[f[2]]+');');out.push('#'+pl+"=PLANE('',#"+ap+');');out.push('#'+af+"=ADVANCED_FACE('',(#"+fb+'),#'+pl+',.T.);');faceIds.push(af)});
  var sh=N(),so=N();out.push('#'+sh+"=CLOSED_SHELL('',("+faceIds.map(function(x){return'#'+x}).join(',')+'));');out.push('#'+so+"=MANIFOLD_SOLID_BREP('',#"+sh+');');solids.push(so)});
 return{lines:out,solids:solids,next:id}}
/* ---- text layout ---- */
function cleanLabel(s){return String(s).replace(/\u00A9/g,'(C)').toUpperCase().replace(/[\r\n\t]+/g,' ').split('').map(function(c){return FONT[c]?c:'?'}).join('').slice(0,40)}
function layoutText(label){var rows=[[],[],[],[],[],[],[]],col=0;for(var i=0;i<label.length;i++){var g=FONT[label[i]].split(',');for(var r=0;r<7;r++)for(var c=0;c<5;c++)if(g[r][c]==='1')rows[r].push(col+c);col+=6}return{rows:rows,cols:col-1}}
function runs(cols){var o=[],s=null,p=null;cols.forEach(function(c){if(s===null){s=p=c}else if(c===p+1)p=c;else{o.push([s,p]);s=p=c}});if(s!==null)o.push([s,p]);return o}
var FACE={top:{U:[1,0,0],V:[0,1,0],N:[0,0,1],o:function(b){return[b.min[0],b.min[1],b.max[2]]},eu:0,ev:1},bottom:{U:[1,0,0],V:[0,-1,0],N:[0,0,-1],o:function(b){return[b.min[0],b.max[1],b.min[2]]},eu:0,ev:1},front:{U:[1,0,0],V:[0,0,1],N:[0,-1,0],o:function(b){return[b.min[0],b.min[1],b.min[2]]},eu:0,ev:2},back:{U:[-1,0,0],V:[0,0,1],N:[0,1,0],o:function(b){return[b.max[0],b.max[1],b.min[2]]},eu:0,ev:2},left:{U:[0,-1,0],V:[0,0,1],N:[-1,0,0],o:function(b){return[b.min[0],b.max[1],b.min[2]]},eu:1,ev:2},right:{U:[0,1,0],V:[0,0,1],N:[1,0,0],o:function(b){return[b.max[0],b.min[1],b.min[2]]},eu:1,ev:2}};
function textBoxes(label,bb,o){
 var F=FACE[o.face||'top'];if(!F)fail('Unknown side for the label.');
 var L=layoutText(label),ext=[bb.max[0]-bb.min[0],bb.max[1]-bb.min[1],bb.max[2]-bb.min[2]],eu=ext[F.eu],ev=ext[F.ev];
 if(!(eu>0&&ev>0))fail('The model is flat on that side, so a label cannot be placed there. Try another side.');
 var s=(o.sizePct||8)/100*ev/7;if(L.cols*s>.9*eu)s=.9*eu/L.cols;var W=L.cols*s,H=7*s,m=.04*Math.min(eu,ev),pos=o.pos||'bl',u0,v0;
 u0=/r/.test(pos)&&pos!=='c'?eu-m-W:pos==='c'?(eu-W)/2:m;v0=/t/.test(pos)&&pos!=='c'?ev-m-H:pos==='c'?(ev-H)/2:m;if(u0<0)u0=0;if(v0<0)v0=0;
 var d=s*.8,O=F.o(bb),list=[];
 function pt(u,v,t){return[O[0]+u*F.U[0]+v*F.V[0]+t*F.N[0],O[1]+u*F.U[1]+v*F.V[1]+t*F.N[1],O[2]+u*F.U[2]+v*F.V[2]+t*F.N[2]]}
 L.rows.forEach(function(cols,r){runs(cols).forEach(function(rn){var a=pt(u0+rn[0]*s,v0+(6-r)*s,0),b=pt(u0+(rn[1]+1)*s,v0+(7-r)*s,d);list.push([[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.min(a[2],b[2])],[Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.max(a[2],b[2])]])})});
 return{list:list,size:s,depth:d,width:W,height:H}}
/* ---- inspect: find the model parts and their size ---- */
function analyse(idx){
 var map=idx.map,reps=[],solids=new Set(),pds=[],schema='';
 map.forEach(function(t,id){var n=nameOf(t);
  if(n==='MANIFOLD_SOLID_BREP'||n==='BREP_WITH_VOIDS')solids.add(id);
  else if(n==='ADVANCED_BREP_SHAPE_REPRESENTATION'||n==='SHAPE_REPRESENTATION'||n==='MANIFOLD_SURFACE_SHAPE_REPRESENTATION'||n==='FACETED_BREP_SHAPE_REPRESENTATION')reps.push(id);
  else if(n==='PRODUCT_DEFINITION')pds.push(id)});
 return{reps:reps,solids:solids,pds:pds}}
function pickRep(idx,a){
 var best=null,bestN=0,re=/^[A-Za-z_0-9]+\s*\(\s*'(?:[^']|'')*'\s*,\s*\(([^)]*)\)\s*,\s*#\d+\s*\)\s*$/;
 for(var i=0;i<a.reps.length;i++){var id=a.reps[i],t=idx.map.get(id),m=re.exec(t);if(!m)continue;var items=refs('('+m[1]+')'),c=items.filter(function(x){return a.solids.has(x)}).length;if(c>bestN){best={id:id,items:items,solidIds:items.filter(function(x){return a.solids.has(x)})};bestN=c}}
 return best}
function bboxOf(idx,startIds){
 var seen=new Set(),stack=startIds.slice(),vpts=[];
 while(stack.length){var id=stack.pop();if(seen.has(id))continue;seen.add(id);var t=idx.map.get(id);if(!t)continue;var n=nameOf(t);
  if(n==='VERTEX_POINT'){var r=refs(t);if(r.length)vpts.push(r[0]);continue}
  if(n==='CARTESIAN_POINT'||n==='DIRECTION'||n==='VECTOR')continue;
  refs(t).forEach(function(x){if(!seen.has(x))stack.push(x)})}
 var mn=[Infinity,Infinity,Infinity],mx=[-Infinity,-Infinity,-Infinity],cnt=0;
 vpts.forEach(function(pid){var t=idx.map.get(pid);if(!t||nameOf(t)!=='CARTESIAN_POINT')return;var m=/\(\s*([^()]*)\s*\)\s*\)\s*$/.exec(t);if(!m)return;var c=m[1].split(',').map(parseFloat);if(c.length<3||c.some(isNaN))return;cnt++;for(var k=0;k<3;k++){if(c[k]<mn[k])mn[k]=c[k];if(c[k]>mx[k])mx[k]=c[k]}});
 if(!cnt)return null;return{min:mn,max:mx,count:cnt}}
function inspect(text){
 var sec=sections(text),idx=index(sec.data),a=analyse(idx),rep=pickRep(idx,a),sch=/FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(sec.header);
 var bb=rep?bboxOf(idx,rep.solidIds):null;
 return{entities:idx.map.size,solids:a.solids.size,products:a.pds.length,schema:sch?sch[1]:'',canLabel:!!(rep&&bb),bbox:bb,repId:rep?rep.id:null,maxId:idx.maxId}}
function apply(text,o){
 o=o||{};var owner=(o.owner||'').trim();if(!owner)fail('Type the copyright or owner text first.');
 if(!o.hidden&&!o.visible)fail('Choose a hidden watermark, a visible label, or both.');
 var sec=sections(text),idx=index(sec.data),a=analyse(idx),notes=[],stats={},id=idx.maxId+1,add=[],newIds=new Set();
 var label=o.visible?cleanLabel((o.label||owner).trim()):'';if(o.visible&&!label.trim())fail('Type the label text for the visible watermark.');
 var data=sec.data,header=sec.header;
 /* visible */
 if(o.visible){
  var rep=pickRep(idx,a);if(!rep)fail('Could not find a solid model in this STEP file to put the label on. Only the hidden watermark can be added to this file.');
  var bb=bboxOf(idx,rep.solidIds);if(!bb)fail('Could not work out the size of the model, so the label cannot be placed. Only the hidden watermark can be added.');
  var tb=textBoxes(label,bb,o);if(!tb.list.length)fail('The label has no visible letters.');
  var dirs={};[['+x',[1,0,0]],['-x',[-1,0,0]],['+y',[0,1,0]],['-y',[0,-1,0]],['+z',[0,0,1]],['-z',[0,0,-1]]].forEach(function(p){var k=id++;dirs[p[0]]=k;add.push('#'+k+"=DIRECTION('',("+p[1].map(fmt).join(',')+'));')});
  var bx=boxes(id,tb.list,dirs);id=bx.next;add.push.apply(add,bx.lines);
  var old=idx.map.get(rep.id),m=/^([A-Za-z_0-9]+\s*\(\s*'(?:[^']|'')*'\s*,\s*\()([^)]*)(\)\s*,\s*#\d+\s*\)\s*)$/.exec(old);
  var nt=m[1]+m[2]+','+bx.solids.map(function(x){return'#'+x}).join(',')+m[3];
  var mm=new RegExp('(^|[\\s;])#'+rep.id+'\\s*=\\s*').exec(data);if(!mm)fail('Could not update the model list in this STEP file.');
  var st=mm.index+mm[0].length;if(data.substr(st,old.length)!==old)fail('Could not update the model list in this STEP file.');
  data=data.slice(0,st)+nt+data.slice(st+old.length);
  stats.blocks=tb.list.length;stats.textSize=tb.size;stats.label=label;stats.bbox=bb;notes.push('Visible label "'+label+'" added on the '+(o.face||'top')+' side as '+tb.list.length+' raised blocks.')}
 /* hidden */
 if(o.hidden){
  var h=editHeader(header,owner);header=h.header;if(h.fields.length)notes.push('Copyright saved in the file header ('+h.fields.join('; ')+').');
  var pd=a.pds[0];
  if(pd){var wid=enc(o.wmId||'n/a'),dt=enc(o.date||''),i1=id++,i2=id++,i3=id++,i4=id++,i5=id++,i6=id++,i7=id++,i8=id++;
   add.push('#'+i1+"=DESCRIPTIVE_REPRESENTATION_ITEM('Copyright','"+enc(owner)+"');");
   add.push('#'+i2+"=DESCRIPTIVE_REPRESENTATION_ITEM('WatermarkId','"+wid+"');");
   add.push('#'+i3+"=DESCRIPTIVE_REPRESENTATION_ITEM('WatermarkDate','"+dt+"');");
   add.push('#'+i4+"=DESCRIPTIVE_REPRESENTATION_ITEM('WatermarkTool','Toolbox ni Irish STEP Watermark');");
   add.push('#'+i5+"=REPRESENTATION_CONTEXT('Watermark','Watermark');");
   add.push('#'+i6+"=REPRESENTATION('Watermark',(#"+i1+',#'+i2+',#'+i3+',#'+i4+'),#'+i5+');');
   add.push('#'+i7+"=PROPERTY_DEFINITION('Copyright','Watermark',#"+pd+');');
   add.push('#'+i8+'=PROPERTY_DEFINITION_REPRESENTATION(#'+i7+',#'+i6+');');
   notes.push('Copyright and watermark ID saved as a property on the product.');stats.property=true}
  else notes.push('No product was found for a property, so the copyright is only in the header and a comment.')}
 if(o.hidden){data='\n/* WATERMARK: '+enc(owner).replace(/\*\//g,'* /')+' | ID '+(o.wmId||'n/a')+' | '+(o.date||'')+' */'+data}
 /* put new entities at the end of the data section */
 if(add.length)data=data.replace(/\s*$/,'')+'\n'+add.join('\n')+'\n';
 var out=sec.pre+header+sec.mid+data+sec.post;
 /* self-check: every reference in the new entities must point to an entity that exists */
 var after=index(sectionsData(out)),bad=0;
 add.forEach(function(l){var m=/^#(\d+)=/.exec(l);if(m)newIds.add(+m[1]);refs(l.replace(/^#\d+=/,'')).forEach(function(r){if(!after.map.has(r))bad++})});
 if(bad)fail('Internal check failed: the result had broken references, so nothing was saved.');
 if(after.map.size!==idx.map.size+newIds.size)fail('Internal check failed: entity numbers clash, so nothing was saved.');
 stats.added=newIds.size;stats.entities=after.map.size;
 return{text:out,notes:notes,stats:stats}}
function sectionsData(t){return sections(t).data}
root.STEPWM={apply:apply,inspect:inspect,cleanLabel:cleanLabel,enc:enc};
if(typeof module!=='undefined'&&module.exports)module.exports=root.STEPWM;
})(typeof window!=='undefined'?window:globalThis);
