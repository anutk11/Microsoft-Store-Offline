// Live diagnostics use the same userscript functions inside Chromium.
// Node transport emulates the GM request contract; never forwards cookies or credentials.
// No package installation or full package downloads.
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const products=[
 ['Media Player','9WZDNCRFJ3PT','Microsoft.ZuneMusic'],
 ['Calculator','9WZDNCRFHVN5','Microsoft.WindowsCalculator'],
 ['Paint','9PCFS5B6T72H','Microsoft.Paint']
];
function allowed(raw,method){
 const u=new URL(raw);
 if(u.username||u.password||u.port)return false;
 if(u.protocol==='http:')return method==='GET'&&/^(?:[a-z0-9-]+\.)*dl\.delivery\.mp\.microsoft\.com$/.test(u.hostname)&&/^\/filestreamingservice\/files\/[a-z0-9-]+$/i.test(u.pathname);
 if(u.protocol!=='https:')return false;
 if(method==='GET'&&u.hostname==='displaycatalog.mp.microsoft.com')return /^\/v7\.0\/products\/[A-Z0-9]{12,16}$/i.test(u.pathname);
 if(method==='GET'&&u.hostname==='storeedgefd.dsx.mp.microsoft.com')return /^\/v9\.0\/(?:packageManifests|products)\/[A-Z0-9]{12,16}$/i.test(u.pathname);
 if(method==='POST'&&u.hostname==='fe3.delivery.mp.microsoft.com')return u.pathname==='/ClientWebService/client.asmx';
 if(method==='POST'&&u.hostname==='fe3cr.delivery.mp.microsoft.com')return u.pathname==='/ClientWebService/client.asmx/secured';
 return method==='GET'&&(u.hostname.endsWith('.delivery.mp.microsoft.com')||u.hostname.endsWith('.download.windowsupdate.com'));
}
function diagnosticCode(e){
 const code=e?.cause?.code||e?.code||e?.name||'UNKNOWN';
 return /^[A-Z0-9_]{1,64}$/.test(code)?code:code==='TimeoutError'?'TIMEOUT':'UNKNOWN';
}
async function transport(o){
 const method=o.method||'GET';if(!allowed(o.url,method))throw Error('Blocked request target');
 let url=o.url,resp;
 const range=o.headers?.Range,cap=range?4*1024*1024:16*1024*1024;
 for(let i=0;i<4;i++){
  resp=await fetch(url,{method,body:method==='POST'?o.data:undefined,headers:o.headers,redirect:'manual',signal:AbortSignal.timeout(20000)});
  if(![301,302,303,307,308].includes(resp.status))break;
  const dest=new URL(resp.headers.get('location'),url).href;
  await resp.body?.cancel();
  if(method!=='GET'||new URL(url).protocol==='http:'||!allowed(dest,method)||new URL(dest).protocol!=='https:')throw Error('Blocked redirect');
  url=dest;
 }
 const headers=[...resp.headers].map(([k,v])=>k+': '+v).join('\r\n');
 const result={status:resp.status,finalUrl:url,responseHeaders:headers,responseText:''};
 if(range&&resp.status!==206){await resp.body?.cancel();return result;}
 const chunks=[];let len=0;
 for await(const chunk of resp.body||[]){len+=chunk.length;if(len>cap)throw Error('Response exceeded diagnostic limit');chunks.push(Buffer.from(chunk));}
 const b=Buffer.concat(chunks);
 if(o.responseType==='arraybuffer')result.base64=b.toString('base64');else result.responseText=b.toString('utf8');
 return result;
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'/usr/bin/google-chrome'),headless:true,args:['--no-sandbox']});
 const report=[];
 try{
  const page=await browser.newPage();
  await page.route('http://localhost:8765/',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>MSO probe</title>'}));
  await page.goto('http://localhost:8765/');
  await page.exposeFunction('msoTransport',async o=>{try{return await transport(o);}catch(e){const code=diagnosticCode(e);console.log(JSON.stringify({transportError:code,host:new URL(o.url).hostname,method:o.method||'GET'}));return {transportError:code};}});
  await page.evaluate(()=>{
   window.module={exports:{}};
   window.GM_xmlhttpRequest=o=>{
    let aborted=false;
    const timer=setTimeout(()=>{if(!aborted){aborted=true;o.ontimeout?.();}},o.timeout||25000);
    window.msoTransport({url:o.url,method:o.method,data:o.data,headers:o.headers,responseType:o.responseType})
      .then(r=>{if(aborted)return;if(r.transportError){o.onerror?.({diagnosticCode:r.transportError});return;}if(r.base64!==undefined){r.response=Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0)).buffer;delete r.base64;}o.onload?.(r);})
      .catch(()=>{if(!aborted)o.onerror?.();}).finally(()=>clearTimeout(timer));
    return {abort(){aborted=true;clearTimeout(timer);o.onabort?.();}};
   };
  });
  await page.addScriptTag({path:path.resolve('userscript/Microsoft-Store-Offline.user.js')});
  for(const [label,id,expected] of products){
   const result=await page.evaluate(async({label,id,expected})=>{
    const f=module.exports,out={label,id,stages:{}};
    const mark=(stage,detail)=>out.stages[stage]=detail;
    let categories;
    try{const data=await f.discoverCatalog(id,'US');categories=data.categories;mark('catalog',{ok:categories.length>0,source:data.source,categories:categories.length,errors:data.errors});}
    catch(e){categories=[];mark('catalog',{ok:false,error:e.message});}
    const endpoint='https://fe3.delivery.mp.microsoft.com/ClientWebService/client.asmx';
    const call=async(url,body)=>f.requestText(url,'POST',body,'application/soap+xml; charset=utf-8');
    const uuid=()=>crypto.randomUUID(),now=()=>new Date().toISOString();
    let cookie,parsed;
    try{const d=f.parseXML(await call(endpoint,f.cookieEnvelope(uuid(),now())));cookie=f.readCookie(d.getElementsByTagNameNS('*','GetCookieResult')[0]);mark('cookie',{ok:true});}
    catch(e){mark('cookie',{ok:false,error:e.message});return out;}
    if(!categories.length)return out;
    try{parsed=f.parseSync(await call(endpoint,f.syncEnvelope(categories[0],cookie,'US',uuid(),now())));if(parsed.cookie)cookie=parsed.cookie;
     mark('sync',{ok:parsed.files.length>0,files:parsed.files.length,unencrypted:parsed.files.filter(x=>x.kind==='msix').length,withSha256:parsed.files.filter(x=>x.sha256).length,warnings:parsed.warnings.length});}
    catch(e){mark('sync',{ok:false,error:e.message});return out;}
    const candidates=parsed.files.filter(x=>x.kind==='msix'&&(x.identifier.toLowerCase().startsWith(expected.toLowerCase()+'_')||x.packageIdentity.toLowerCase()===expected.toLowerCase()));
    mark('mainCandidates',{ok:candidates.length>0,count:candidates.length});
    let found=false,tries=0;
    for(const candidate of candidates.slice(0,6)){
      tries++;
      try{
       const locations=f.parseLocations(await call(f.FE3_SECURED,f.infoEnvelope(candidate,cookie,'US',uuid(),now())));
       const item=f.matchLocations([candidate],locations)[0];if(!item.url)continue;
       found=true;mark('url',{ok:true,tries,sha256:!!item.sha256,originalHttp:!!item.httpUrl});
       const budget={requests:30,bytes:8*1024*1024};
       const region=f.rangeSource(item,budget,true);const bytes=await region.read(0,Math.min(4,item.size));
       mark('range',{ok:bytes[0]===80&&bytes[1]===75,bytes:bytes.length});
       const m=await f.inspectPackage(region,item.name.split('.').pop().toLowerCase(),'x64');
       mark('manifest',{ok:m.name.toLowerCase()===expected.toLowerCase(),name:m.name,version:m.version,required:m.requirements.length});
       if(out.stages.manifest.ok){
        if(item.sha256&&item.size<=32*1024*1024){
          const full=f.rangeSource(item,{requests:Math.ceil(item.size/(4*1024*1024)),bytes:item.size},true),hash=new f.Sha256();
          for(let off=0;off<item.size;){const b=await full.read(off,Math.min(4*1024*1024,item.size-off));hash.update(b);off+=b.length;}
          mark('fullHash',{ok:hash.finish()===item.sha256,size:item.size});
        }else mark('fullHash',{ok:false,skipped:'Package exceeds 32 MiB diagnostic cap or lacks SHA256'});
        return out;
       }
      }catch(e){mark('lastCandidateError',{ok:false,error:e.message});}
    }
    if(!found)mark('url',{ok:false,tries});
    return out;
   },{label,id,expected});
   // Only stage counters, package name/version and sanitized errors are emitted.
   report.push(result);console.log(JSON.stringify(result));
  }
 }finally{await browser.close();}
 fs.writeFileSync('live-probe-report.json',JSON.stringify(report,null,2));
 if(!report.every(r=>r.stages.manifest?.ok))process.exitCode=1;
})().catch(e=>{console.error('Live probe infrastructure error:',e.message);process.exitCode=2;});
