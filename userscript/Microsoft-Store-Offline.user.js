// ==UserScript==
// @name         Microsoft Store Offline - FE3 POC
// @namespace    ms-store-offline
// @version      0.2.0
// @description  Inspect Microsoft Store package metadata; offline EXE generation is not implemented yet.
// @match        https://apps.microsoft.com/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @connect      displaycatalog.mp.microsoft.com
// @connect      storeedgefd.dsx.mp.microsoft.com
// @connect      fe3.delivery.mp.microsoft.com
// @connect      fe3cr.delivery.mp.microsoft.com
// @noframes
// ==/UserScript==
(function () {
  'use strict';
  const arr = x => Array.isArray(x) ? x : [];
  const str = x => typeof x === 'string' ? x : '';
  const validId = x => typeof x === 'string' && /^[A-Z0-9]{12,16}$/i.test(x);
  function productId(url) {
    try {
      const u = new URL(url);
      if (u.origin !== 'https://apps.microsoft.com') return null;
      const p = u.pathname.split('/').filter(Boolean);
      const id = p.at(-1);
      return p.includes('detail') && validId(id) ? id.toUpperCase() : null;
    } catch { return null; }
  }
  function endpoints(id, market = 'US') {
    if (!validId(id) || !/^[A-Z]{2}$/.test(market)) throw Error('Invalid product or market');
    return {
      catalog: 'https://displaycatalog.mp.microsoft.com/v7.0/products/'+id+'?fieldsTemplate=Details&market='+market+'&languages=en-US%2Cneutral&catalogIds=4',
      manifest: 'https://storeedgefd.dsx.mp.microsoft.com/v9.0/packageManifests/'+id+'?Market='+market
    };
  }
  function packageType(format) {
    const f = str(format).toLowerCase().replace(/^\./, '');
    if (/^e(?:appx|msix)(?:bundle)?$/.test(f)) return 'encrypted';
    if (/^(?:appx|msix)(?:bundle)?$/.test(f)) return 'msix';
    if (/^(?:exe|msi|wix|inno|nsis|nullsoft|burn|portable)$/.test(f)) return 'win32';
    return 'unknown';
  }
  function parseCatalog(body) {
    const product = body?.Product;
    if (!product || !Array.isArray(product.DisplaySkuAvailabilities)) throw Error('Unexpected DisplayCatalog schema');
    return arr(product.DisplaySkuAvailabilities).flatMap(({Sku: sku} = {}) =>
      arr(sku?.Properties?.Packages).map(p => {
        let f = p?.FulfillmentData;
        if (typeof f === 'string') { try { f = JSON.parse(f); } catch { f = null; } }
        return {sku: str(sku.SkuId), id: str(p?.PackageId), format: str(p?.PackageFormat), kind: packageType(p?.PackageFormat), architectures: arr(p?.Architectures).filter(x => typeof x === 'string'), languages: arr(p?.Languages).filter(x => typeof x === 'string'), wuCategoryId: str(f?.WuCategoryId || p?.WuCategoryId), contentId: str(p?.ContentId)};
      }));
  }
  function safeHttps(s) {
    try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password ? u.href : null; } catch { return null; }
  }
  function parseManifest(body) {
    const versions = body?.Data?.Versions ?? body?.data?.Versions;
    if (!Array.isArray(versions)) throw Error('Unexpected StoreEdge manifest schema');
    return versions.flatMap(v => arr(v.Installers).map(i => ({version: str(v.PackageVersion), architecture: str(i.Architecture), type: str(i.InstallerType), kind: packageType(i.InstallerType), url: safeHttps(i.InstallerUrl), sha256: /^[a-f0-9]{64}$/i.test(str(i.InstallerSha256)) ? i.InstallerSha256.toLowerCase() : null}))).filter(i => i.url);
  }
  const FE3='https://fe3.delivery.mp.microsoft.com/ClientWebService/client.asmx';
  const WU='http://www.microsoft.com/SoftwareDistribution/Server/ClientWebService';
  const xmlEscape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  function cookieEnvelope(uuid, now) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uuid) || !Number.isFinite(Date.parse(now))) throw Error('Invalid SOAP parameters');
    const created=new Date(now).toISOString(), expires=new Date(Date.parse(created)+300000).toISOString();
    return '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://www.w3.org/2005/08/addressing"><s:Header>'+
      '<a:Action s:mustUnderstand="1">'+WU+'/GetCookie</a:Action><a:MessageID>urn:uuid:'+xmlEscape(uuid)+'</a:MessageID><a:To s:mustUnderstand="1">'+FE3+'</a:To>'+
      '<o:Security s:mustUnderstand="1" xmlns:o="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><u:Timestamp xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"><u:Created>'+created+'</u:Created><u:Expires>'+expires+'</u:Expires></u:Timestamp>'+
      '<WindowsUpdateTicketsToken xmlns="http://schemas.microsoft.com/msus/2014/10/WindowsUpdateAuthorization" xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd" u:id="ClientMSA"/></o:Security></s:Header>'+
      '<s:Body><GetCookie xmlns="'+WU+'"><oldCookie><Expiration>2016-07-27T07:18:09Z</Expiration></oldCookie><lastChange>2015-10-21T17:01:07.1472913Z</lastChange><currentTime>'+created+'</currentTime><protocolVersion>2.50</protocolVersion></GetCookie></s:Body></s:Envelope>';
  }
  function requestText(url, method='GET', data, contentType) {
    return new Promise((resolve,reject)=>{
      GM_xmlhttpRequest({method,url,data,anonymous:true,timeout:20000,headers:contentType?{'Content-Type':contentType}:{Accept:'application/json'},onload:r=>{
        try {
          if(r.status<200||r.status>=300) throw Error('HTTP '+r.status);
          if(new URL(r.finalUrl||url).origin!==new URL(url).origin) throw Error('Unexpected redirect');
          if(typeof r.responseText!=='string'||r.responseText.length>16*1024*1024) throw Error('Invalid or oversized metadata');
          resolve(r.responseText);
        }catch(e){reject(e);}
      },onerror:()=>reject(Error('Network error')),ontimeout:()=>reject(Error('Request timed out')),onabort:()=>reject(Error('Request aborted'))});
    });
  }
  async function getJSON(url){return JSON.parse(await requestText(url));}

  const guid = x => typeof x==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
  function catalogCategories(body) {
    const product=body?.Product;
    if(!product || !Array.isArray(product.DisplaySkuAvailabilities)) throw Error('Unexpected DisplayCatalog schema');
    const categories=new Set();
    function collect(data) {
      if(typeof data==='string'){try{data=JSON.parse(data);}catch{return;}}
      if(guid(data?.WuCategoryId)) categories.add(data.WuCategoryId.toLowerCase());
    }
    for(const {Sku:sku} of product.DisplaySkuAvailabilities){
      collect(sku?.Properties?.FulfillmentData);
      for(const p of arr(sku?.Properties?.Packages)){collect(p?.FulfillmentData);collect(p);}
    }
    return [...categories];
  }
  const BASELINE=[1,2,3,10,11,17,19,2359974,2359977,5143990,5169043,5169044,5169047,8788830,8806526,9125350,9154769,10809856,23110993,23110994,23110995,23110996,23110999,23111000,23111001,23111002,23111003,23111004,24513870,28880263,30077688,30486944,59830006,59830007,59830008,60484010,62450018,62450019,62450020,98959022,98959023,98959024,98959025,98959026,105939029,105995585,106017178,107825194,117765322,129905029,130040030,130040031,130040032,130040033,133399034,138372035,138372036,139536037,139536038,139536039,139536040,142045136,158941041,158941042,158941043,158941044,159776047,160733048,160733049,160733050,160733051,160733055,160733056,161870057,161870058,161870059];
  function deviceAttributes(market){
    if(!/^(US|IL)$/.test(market))throw Error('Unsupported market');
    return ['App=WU_STORE','AppVer=0.0.0.0','DeviceFamily=Windows.Desktop','OSArchitecture=AMD64','OSVersion=10.0.22621.1','InstallationType=Client','FlightRing=Retail','IsFlightingEnabled=0','BranchReadinessLevel=CB','AttrDataVer=21','OSSkuId=48','InstallLanguage=en-'+market,'OSUILocale=en-'+market,'FlightContent=Mainline','UpdateManagementGroup=2'].join(';')+';';
  }
  function soapEnvelope(action,body,uuid,now,secured=false){
    if(!['SyncUpdates','GetExtendedUpdateInfo2'].includes(action))throw Error('Invalid action');
    const template=cookieEnvelope(uuid,now);
    const header=template.slice(0,template.indexOf('<s:Body>')).replace(WU+'/GetCookie',WU+'/'+action).replace(FE3+'</a:To>',FE3+(secured?'/secured':'')+'</a:To>');
    return header+'<s:Body><'+action+' xmlns="'+WU+'">'+body+'</'+action+'></s:Body></s:Envelope>';
  }
  function cookieXML(cookie){
    if(!cookie||!Number.isFinite(Date.parse(cookie.expires))||!cookie.data||cookie.data.length>65536)throw Error('Invalid FE3 cookie');
    return '<cookie><Expiration>'+xmlEscape(cookie.expires)+'</Expiration><EncryptedData>'+xmlEscape(cookie.data)+'</EncryptedData></cookie>';
  }
  function tags(name,values,inner){return '<'+name+'>'+values.map(v=>'<'+inner+'>'+xmlEscape(v)+'</'+inner+'>').join('')+'</'+name+'>';}
  function syncEnvelope(category,cookie,market,uuid,now){
    if(!guid(category))throw Error('Invalid category');
    const attrs=deviceAttributes(market),lang='en-'+market;
    const body=cookieXML(cookie)+'<parameters><ExpressQuery>false</ExpressQuery>'+tags('InstalledNonLeafUpdateIDs',BASELINE,'int')+'<OtherCachedUpdateIDs/><SkipSoftwareSync>false</SkipSoftwareSync><NeedTwoGroupOutOfScopeUpdates>true</NeedTwoGroupOutOfScopeUpdates><FilterAppCategoryIds><CategoryIdentifier><Id>'+category+'</Id></CategoryIdentifier></FilterAppCategoryIds><TreatAppCategoryIdsAsInstalled>true</TreatAppCategoryIdsAsInstalled><AlsoPerformRegularSync>false</AlsoPerformRegularSync><ComputerSpec/><ExtendedUpdateInfoParameters>'+tags('XmlUpdateFragmentTypes',['Core','Extended','Published'],'XmlUpdateFragmentType')+tags('Locales',[lang,'en'],'string')+'</ExtendedUpdateInfoParameters>'+tags('ClientPreferredLanguages',[lang],'string')+'<ProductsParameters><SyncCurrentVersionOnly>false</SyncCurrentVersionOnly><DeviceAttributes>'+xmlEscape(attrs)+'</DeviceAttributes><CallerAttributes>Interactive=1;IsSeeker=0;</CallerAttributes><Products/></ProductsParameters></parameters>';
    return soapEnvelope('SyncUpdates',body,uuid,now);
  }
  function infoEnvelope(update,cookie,market,uuid,now){
    if(!guid(update.updateId)||!/^\d{1,10}$/.test(String(update.revision)))throw Error('Invalid revision');
    const body=cookieXML(cookie)+'<updateIDs><UpdateIdentity><UpdateID>'+update.updateId+'</UpdateID><RevisionNumber>'+update.revision+'</RevisionNumber></UpdateIdentity></updateIDs>'+tags('infoTypes',['FileUrl'],'XmlUpdateFragmentType')+'<deviceAttributes>'+xmlEscape(deviceAttributes(market))+'</deviceAttributes>';
    return soapEnvelope('GetExtendedUpdateInfo2',body,uuid,now,true);
  }
  function parseXML(raw, fragment=false){
    if(typeof raw!=='string'||raw.length>16*1024*1024||/<!DOCTYPE|<!ENTITY/i.test(raw))throw Error('Invalid or oversized XML');
    const d=new DOMParser().parseFromString(fragment?'<root>'+raw+'</root>':raw,'application/xml');
    if(d.getElementsByTagNameNS('*','parsererror').length||d.getElementsByTagNameNS('*','Fault').length)throw Error('FE3 XML or SOAP fault');
    return d;
  }
  const nodes=(n,k)=>Array.from(n?.getElementsByTagNameNS('*',k)||[]);
  const first=(n,k)=>nodes(n,k)[0];
  const val=(n,k)=>first(n,k)?.textContent?.trim()||'';
  const direct=(n,k)=>Array.from(n?.children||[]).find(x=>x.localName===k);
  function readCookie(n){
    const data=val(n,'EncryptedData'),expires=val(n,'Expiration');
    if(!data||!Number.isFinite(Date.parse(expires)))throw Error('No valid FE3 cookie');
    return {data,expires};
  }
  function digestKey(s){
    if(typeof s!=='string')return null;
    s=s.trim();
    if(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(s))return s.toLowerCase();
    try{const b=atob(s);if(b.length!==20&&b.length!==32)return null;return Array.from(b,c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');}catch{return null;}
  }
  function parseSync(raw){
    const d=parseXML(raw),result=first(d,'SyncUpdatesResult');
    if(!result)throw Error('Missing SyncUpdatesResult');
    const core=new Map();
    for(const n of nodes(first(result,'NewUpdates'),'UpdateInfo')){
      const id=direct(n,'ID')?.textContent?.trim(),xml=direct(n,'Xml')?.textContent;
      if(id&&xml){if(core.has(id))throw Error('Duplicate update ID');core.set(id,xml);}
    }
    const files=[],warnings=[];
    for(const n of nodes(first(result,'ExtendedUpdateInfo'),'Update')){
      const id=direct(n,'ID')?.textContent?.trim(),ext=direct(n,'Xml')?.textContent;
      if(!id||!ext||!core.has(id))continue;
      try{
        const meta=parseXML(core.get(id)+ext,true),identity=first(meta,'UpdateIdentity');
        const updateId=identity?.getAttribute('UpdateID'),revision=identity?.getAttribute('RevisionNumber');
        if(!guid(updateId)||!/^\d{1,10}$/.test(revision||''))continue;
        const packageIdentity=first(meta,'ExtendedProperties')?.getAttribute('PackageIdentityName')||'';
        for(const f of nodes(first(meta,'Files'),'File')){
          const name=f.getAttribute('FileName')||'',kind=packageType(name.split('.').pop()),digest=digestKey(f.getAttribute('Digest'));
          if(!['encrypted','msix'].includes(kind)||f.getAttribute('PatchingType')==='DynamicMetadata'||/^Abm_/i.test(name)||!digest)continue;
          const identifier=f.getAttribute('InstallerSpecificIdentifier')||packageIdentity;
          const architecture=identifier.match(/_(x64|x86|arm64|arm|neutral)_/i)?.[1]?.toLowerCase()||'unknown';
          const bytes=Number(f.getAttribute('Size'));
          files.push({updateId,revision,name,identifier,packageIdentity,architecture,kind,digest,size:Number.isSafeInteger(bytes)&&bytes>0?bytes:null});
        }
      }catch{warnings.push('Unparseable revision '+id);}
    }
    const c=first(result,'NewCookie');
    return {files,warnings,cookie:c?readCookie(c):null};
  }
  function safeCdn(s){
    const url=safeHttps(s);
    if(!url)return null;
    const host=new URL(url).hostname;
    return host.endsWith('.delivery.mp.microsoft.com')||host.endsWith('.download.windowsupdate.com')?url:null;
  }
  function parseLocations(raw){
    const d=parseXML(raw),r=first(d,'GetExtendedUpdateInfo2Result');
    if(!r)throw Error('Missing file-location result');
    return nodes(r,'FileLocation').map(n=>({digest:digestKey(val(n,'FileDigest')),url:safeCdn(val(n,'Url'))})).filter(x=>x.digest&&x.url);
  }
  function matchLocations(files,locations,now=Date.now()){
    const byDigest=new Map();
    for(const loc of locations){
      const url=safeCdn(loc.url),digest=digestKey(loc.digest);
      if(!url||!digest)continue;
      const p=new URL(url).searchParams.get('P1');
      if(p&&/^\d+$/.test(p)&&Number(p)*1000<=now)continue;
      if(!byDigest.has(digest))byDigest.set(digest,url);
    }
    return files.map(f=>({...f,url:f.kind==='msix'?byDigest.get(f.digest)||null:null}));
  }
  async function resolveFE3(categories,market){
    if(!categories.length)return {status:'no-category',files:[],warnings:[]};
    if(categories.length>4)throw Error('Too many categories; manual review required');
    const soap=async(url,body)=>requestText(url,'POST',body,'application/soap+xml; charset=utf-8');
    const uuid=()=>crypto.randomUUID(),now=()=>new Date().toISOString();
    const doc=parseXML(await soap(FE3,cookieEnvelope(uuid(),now())));
    let cookie=readCookie(first(doc,'GetCookieResult'));
    const files=[],warnings=[];
    for(const category of categories){
      const parsed=parseSync(await soap(FE3,syncEnvelope(category,cookie,market,uuid(),now())));
      if(parsed.cookie)cookie=parsed.cookie;
      warnings.push(...parsed.warnings);
      const groups=new Map();
      for(const f of parsed.files){
        if(f.kind==='encrypted'){files.push({...f,url:null});continue;}
        const key=f.updateId+':'+f.revision;
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(f);
      }
      if(groups.size>80)throw Error('Too many revisions; manual review required');
      for(const group of groups.values()){
        try{
          const locations=parseLocations(await soap(FE3+'/secured',infoEnvelope(group[0],cookie,market,uuid(),now())));
          files.push(...matchLocations(group,locations));
        }catch(e){warnings.push('Revision '+group[0].updateId+': '+e.message);files.push(...group.map(f=>({...f,url:null})));}
      }
    }
    const unique=[...new Map(files.map(f=>[f.updateId+':'+f.revision+':'+f.digest,f])).values()];
    return {status:unique.some(f=>f.url)?'candidate-links':'no-links',files:unique,warnings,offlineStatus:'unverified'};
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={productId,endpoints,packageType,parseCatalog,parseManifest,cookieEnvelope,catalogCategories,syncEnvelope,infoEnvelope,digestKey,parseSync,parseLocations,matchLocations};return;}
  const ID='ms-offline-poc';
  let current=null;
  function refresh(){
    const id=productId(location.href);
    let host=document.getElementById(ID);
    if(!id){host?.remove();current=null;return;}
    if(host&&current===id)return;
    host?.remove();current=id;
    host=document.createElement('div');host.id=ID;
    host.style.cssText='position:fixed!important;bottom:24px!important;left:24px!important;z-index:2147483647!important;display:block!important';
    const shadow=host.attachShadow({mode:'open'});
    shadow.innerHTML='<style>button,select{font:14px Arial;padding:10px;border:1px solid #aaa;border-radius:8px}button{background:#0067c0;color:white;cursor:pointer}button:disabled{opacity:.6}section{width:min(560px,85vw);max-height:65vh;overflow:auto;background:#fff;color:#111;border:1px solid #999;padding:14px;border-radius:10px;box-shadow:0 4px 24px #0004;font:14px Arial}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12px monospace}a{color:#005ca8;overflow-wrap:anywhere}section[hidden]{display:none}</style><button id="toggle">בדיקת התקנה אופליין</button><section hidden><strong>Catalog POC 0.2.0</strong><p>בדיקת מידע בלבד – לא נוצר EXE.</p><label>שוק <select><option>US</option><option>IL</option></select></label> <button id="check">בדוק חבילות</button><pre></pre><div id="links"></div></section>';
    const section=shadow.querySelector('section'),check=shadow.querySelector('#check'),out=shadow.querySelector('pre'),links=shadow.querySelector('#links');
    shadow.querySelector('#toggle').onclick=()=>{section.hidden=!section.hidden;};
    check.onclick=async()=>{
      check.disabled=true;out.textContent='Checking Microsoft endpoints…';links.replaceChildren();
      try{
        const urls=endpoints(id,shadow.querySelector('select').value);
        const market=shadow.querySelector('select').value;
        const catalog=getJSON(urls.catalog);
        const r=await Promise.allSettled([catalog.then(parseCatalog),getJSON(urls.manifest).then(parseManifest),catalog.then(catalogCategories).then(c=>resolveFE3(c,market))]);
        if(!host.isConnected||current!==id)return;
        const value=x=>x.status==='fulfilled'?x.value:{error:String(x.reason)};
        out.textContent=JSON.stringify({productId:id,offlineStatus:'unverified',catalog:value(r[0]),installers:value(r[1]),fe3:value(r[2])},null,2);
        if(r[1].status==='fulfilled')for(const item of r[1].value){
          if(item.kind!=='win32')continue;
          const a=document.createElement('a');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Original '+item.type+' ('+(item.architecture||'unknown arch')+') – offline and hash not verified';links.append(a,document.createElement('br'));
        }
        if(r[2].status==='fulfilled')for(const f of r[2].value.files){
          if(!f.url)continue;
          const a=document.createElement('a');a.href=f.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=(f.identifier||f.name)+' – candidate, not verified for offline install';links.append(a,document.createElement('br'));
        }
      }catch(e){out.textContent=String(e);}finally{check.disabled=false;}
    };
    document.documentElement.append(host);
  }
  setInterval(refresh,700);refresh();
})();
