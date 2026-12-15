// Live diagnostics use the same userscript functions inside Chromium.
// Node transport emulates the GM request contract; never forwards cookies or credentials.
// No package installation. Bounded full downloads; optional real overlay preflight.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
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
// Independently probe TLS handshakes without SOAP, redirects, credentials or
// trust exceptions. Do not print certificates, environment paths or raw errors.
// On Linux compare Node with the system OpenSSL verifier, independently.
// No shell, application data, chain dump or trust overrides. Export only
// numeric diagnostics from failed verification, never subprocess text.
function systemVerifier(host){
 const child=spawnSync('openssl',['s_client','-brief','-connect',host+':443',
  '-servername',host,'-verify_hostname',host,'-verify_return_error'],{
  input:'',encoding:'utf8',timeout:15000,killSignal:'SIGKILL',maxBuffer:65536
 });
 if(child.error)return {ok:false,code:diagnosticCode(child.error)};
 const output=String(child.stderr||'')+'\n'+String(child.stdout||'');
 const error=/^verify error:num=(\d{1,4}):/m.exec(output);
 const depth=/^depth=(\d{1,3})\b/m.exec(output);
 if(child.status===0&&!error&&/^Verification: OK\s*$/m.test(output))return {ok:true};
 return {ok:false,exit:child.status,verifyError:error?Number(error[1]):null,
  depth:depth?Number(depth[1]):null};
}
async function tlsDiagnostics(){
 const tls=require('node:tls'),os=require('node:os');
 const trustCounts={};
 for(const kind of ['default','bundled','system','extra']){
  try{trustCounts[kind]=tls.getCACertificates(kind).length;}catch{trustCounts[kind]=null;}
 }
 const environment={node:process.version,openssl:process.versions.openssl,platform:process.platform,release:os.release(),systemCAFlag:process.execArgv.includes('--use-system-ca'),trustCounts,customCAEnvironmentPresent:!!(process.env.NODE_EXTRA_CA_CERTS||process.env.SSL_CERT_FILE||process.env.SSL_CERT_DIR)};
 const hosts=['fe3.delivery.mp.microsoft.com','fe3cr.delivery.mp.microsoft.com','tlu.dl.delivery.mp.microsoft.com'];
 const results=await Promise.all(hosts.map(host=>new Promise(resolve=>{
  let socket,finished=false;
  const done=row=>{if(finished)return;finished=true;clearTimeout(timer);socket?.destroy();resolve({host,...row});};
  const timer=setTimeout(()=>done({ok:false,code:'TIMEOUT'}),15000);
  try{
   socket=tls.connect({host,port:443,servername:host,rejectUnauthorized:true},()=>{
    if(!socket.authorized){done({ok:false,code:'UNAUTHORIZED'});return;}
    let peer=socket.getPeerCertificate(true),depth=0;const fingerprints=new Set();
    while(peer?.fingerprint256&&depth<16&&!fingerprints.has(peer.fingerprint256)){
     fingerprints.add(peer.fingerprint256);depth++;peer=peer.issuerCertificate;
    }
    done({ok:true,protocol:socket.getProtocol(),peerChainDepth:depth});
   });
   socket.once('error',e=>done({ok:false,code:diagnosticCode(e)}));
  }catch(e){done({ok:false,code:diagnosticCode(e)});}
 })));
 if(process.platform==='linux'){
  for(const row of results)row.systemOpenSSL=systemVerifier(row.host);
 }
 return {environment,results};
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
  if(o.redirect==='error'||method!=='GET'||new URL(url).protocol==='http:'||!allowed(dest,method)||new URL(dest).protocol!=='https:')throw Error('Blocked redirect');
  url=dest;
 }
 if([301,302,303,307,308].includes(resp.status)){await resp.body?.cancel();throw Error('Redirect limit exceeded');}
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
 if(process.env.MSO_TLS_DIAGNOSTICS==='1'){
  const result=await tlsDiagnostics();
  fs.writeFileSync('live-tls-report.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
  // The independent probes are observations, not substitutes for live FE3.
  // A trust failure stays a failed observation; FE3 acceptance is separate.
 }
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
    window.msoTransport({url:o.url,method:o.method,data:o.data,headers:o.headers,responseType:o.responseType,redirect:o.redirect})
      .then(r=>{if(aborted)return;if(r.transportError){o.onerror?.({diagnosticCode:r.transportError});return;}if(r.base64!==undefined){r.response=Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0)).buffer;delete r.base64;}o.onload?.(r);})
      .catch(()=>{if(!aborted)o.onerror?.();}).finally(()=>clearTimeout(timer));
    return {abort(){aborted=true;clearTimeout(timer);o.onabort?.();}};
   };
  });
  await page.addScriptTag({path:path.resolve('userscript/Microsoft-Store-Offline.user.js')});
  if(process.env.MSO_PROFILE_COMPARE==='1'){
   // Same product, market, architecture and transport policy. Change only OS.
   // No full package downloads, no deployment and no raw signed URLs in reports.
   const result=await page.evaluate(async()=>{
    const f=module.exports,id='9WZDNCRFHVN5',market='IL',arch='x64';
    const profiles=['10.0.22621.0','10.0.26100.0'],rows=[];
    const catalog=await f.discoverCatalog(id,market);
    const binding=f.selectProductBinding(id,catalog.families||[]);
    if(binding.family?.toLowerCase()!=='microsoft.windowscalculator_8wekyb3d8bbwe'||!catalog.categories.length)throw Error('Calculator product binding unavailable');
    for(const os of profiles){
     const row={os,market,arch,status:'failed'};
     rows.push(row);
     try{
      const resolved=await f.resolveFE3(catalog.categories,market,arch,os);
      row.count=resolved.files.length;row.warningCount=resolved.warnings.length;
      row.xaml=resolved.files.filter(x=>x.kind==='msix'&&/^Microsoft\.UI\.Xaml\.2\.8_/i.test(x.identifier||'')&&/_(x64|neutral)_/i.test(x.identifier)).map(x=>({identity:x.identifier,hasUrl:!!x.url,hasOriginalHttp:!!x.httpUrl,hasSha256:!!x.sha256,revision:String(x.revision)}));
      row.top=f.rankMainCandidates(resolved.files,binding.family,arch).slice(0,5).map(x=>({version:x.version,date:x.updateDate,identity:resolved.files[x.index].identifier}));
      const result=await f.autoPlan(resolved.files,binding.family,arch,os,()=>{},true);
      row.selected=result.candidate.version;
      row.packages=result.items.map(x=>({identity:x.identity,bytes:x.size,transport:x.allowHttp?'original-http':'https'}));
      row.status='passed';
     }catch(e){
      // Preserve only bounded, known-safe failure classes; never emit a raw URL.
      const message=String(e?.message||'');
      row.errorClass=/status 403/.test(message)?'range-403':/status 408|Range timeout/.test(message)?'transport-timeout':/Missing, conflicting, or cyclic/.test(message)?'dependency-plan':/No verified candidate plan/.test(message)?'candidate-plan':'other';
     }
    }
    return rows;
   });
   fs.writeFileSync('live-profile-report.json',JSON.stringify(result,null,2));
   console.log(JSON.stringify(result));
   if(result.length!==2||result.some(x=>x.status!=='passed'))process.exitCode=1;
   return;
  }
  if(process.env.MSO_REAL_OVERLAY==='1'){
   const target=products.find(x=>x[1]===(process.env.MSO_PRODUCT_ID||'9WZDNCRFHVN5'));
   if(!target)throw Error('Unknown integration target');
   const [label,id,expected]=target;
   const stubPath=path.resolve(process.env.MSO_STUB||'build/Release/StoreOfflineInstaller.exe');
   const output=path.resolve('build/live-'+id+'-overlay.exe'),stub=fs.readFileSync(stubPath);
   const cap=(label==='Paint'?1024:384)*1024*1024;
   let fd=null,written=0,complete=false,created=false;
   const report={target:label,id,status:'failed',stages:{}};
   try{
    await page.exposeFunction('msoWrite',data=>{
     if(typeof data!=='string'||data.length>6*1024*1024)throw Error('Invalid bridge chunk');
     const b=Buffer.from(data,'base64');
     if(!b.length||b.length>4*1024*1024||written+b.length>cap)throw Error('Overlay size limit');
     if(fd===null){fd=fs.openSync(output,'wx');created=true;}
     for(let p=0;p<b.length;)p+=fs.writeSync(fd,b,p,b.length-p);
     written+=b.length;
    });
    const result=await page.evaluate(async({stub64,cap,id,expected})=>{
     const f=module.exports,out={stages:{}};
     try{
      const catalog=await f.discoverCatalog(id,'US');
      const binding=f.selectProductBinding(id,catalog.families||[]);
      out.stages.catalog={ok:catalog.categories.length>0,source:catalog.source,families:catalog.families||[],binding};
      if(!binding.family||binding.family.toLowerCase()!==expected.toLowerCase()+'_8wekyb3d8bbwe')throw Error('Product binding is missing or conflicts with expected test identity');
      const resolved=await f.resolveFE3(catalog.categories,'US');
      out.stages.fe3={ok:resolved.files.some(x=>x.url),count:resolved.files.length,warnings:resolved.warnings.length};
      const ranked=f.rankMainCandidates(resolved.files,binding.family,'x64');
      out.stages.ranking={count:ranked.length,candidates:ranked.slice(0,5).map(x=>({version:x.version,bundle:x.bundle,architecture:x.architecture}))};
      let selected;
      try{
       const result=await f.autoPlan(resolved.files,binding.family,'x64','10.0.26100.0',()=>{},true);
       selected=result.items;
       const size=selected.reduce((n,x)=>n+x.size,0);
       out.stages.plan={ok:true,version:result.candidate.version,packages:selected.map(x=>({identity:x.identity,size:x.size})),bytes:size};
       if(size>cap-8*1024*1024){out.stages.archive={ok:false,skipped:'Package total exceeds integration budget',cap};return out;}
      }catch(e){out.stages.plan={ok:false,error:e.message};return out;}
      const sink={async write(b){
       let binary='';
       for(let p=0;p<b.length;p+=32768)binary+=String.fromCharCode(...b.subarray(p,p+32768));
       await window.msoWrite(btoa(binary));
      }};
      const native=Uint8Array.from(atob(stub64),c=>c.charCodeAt(0));
      await f.buildArchive(sink,native,selected,f.downloadChunks);
      out.stages.archive={ok:true};return out;
     }catch(e){out.error=e.message;return out;}
    },{stub64:stub.toString('base64'),cap,id,expected});
    report.stages=result.stages;if(result.error)report.error=result.error;
    if(fd!==null){fs.closeSync(fd);fd=null;}
    if(result.stages.archive?.ok){
     const native=spawnSync(stubPath,['--embedded-check',output],{encoding:'utf8',timeout:300000,maxBuffer:1024*1024,windowsHide:true});
     report.stages.native={ok:native.status===0&&native.stdout.includes('EMBEDDED_PREFLIGHT_PASS'),exitCode:native.status};
     if(!report.stages.native.ok)report.stages.native.error=(native.stderr||native.error?.code||'Native preflight failed').slice(0,1000);
     complete=report.stages.native.ok;
    }
   }finally{
    if(fd!==null)fs.closeSync(fd);
    if(created&&fs.existsSync(output))fs.unlinkSync(output);
    report.status=complete?'passed':'failed';
    report.writtenBytes=written;
    fs.writeFileSync('live-overlay-report.json',JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
   }
   if(!complete)process.exitCode=1;
   return;
  }
  for(const [label,id,expected] of products){
   const result=await page.evaluate(async({label,id,expected})=>{
    const f=module.exports,out={label,id,stages:{}};
    const mark=(stage,detail)=>out.stages[stage]=detail;
    let categories;
    try{const data=await f.discoverCatalog(id,'US');categories=data.categories;mark('catalog',{ok:categories.length>0,source:data.source,categories:categories.length,families:data.families||[],binding:f.selectProductBinding(id,data.families||[]),errors:data.errors});}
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
 if(!report.every(r=>r.stages.manifest?.ok&&(r.stages.fullHash?.ok||r.stages.fullHash?.skipped)))process.exitCode=1;
})().catch(e=>{console.error('Live probe infrastructure error:',e.message);process.exitCode=2;});
