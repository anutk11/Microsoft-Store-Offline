// ==UserScript==
// @name         Microsoft Store Offline - Catalog POC
// @namespace    ms-store-offline
// @version      0.1.1
// @description  Inspect Microsoft Store package metadata; offline EXE generation is not implemented yet.
// @match        https://apps.microsoft.com/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @connect      displaycatalog.mp.microsoft.com
// @connect      storeedgefd.dsx.mp.microsoft.com
// @connect      fe3.delivery.mp.microsoft.com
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
  async function probeFE3(){
    const raw=await requestText(FE3,'POST',cookieEnvelope(crypto.randomUUID(),new Date().toISOString()),'application/soap+xml; charset=utf-8');
    if(/<!DOCTYPE/i.test(raw)) throw Error('Unexpected XML doctype');
    const doc=new DOMParser().parseFromString(raw,'application/xml');
    if(doc.getElementsByTagName('parsererror').length || doc.getElementsByTagNameNS('*','Fault').length) throw Error('FE3 XML or SOAP fault');
    const result=doc.getElementsByTagNameNS('*','GetCookieResult')[0];
    const cookie=result?.getElementsByTagNameNS('*','EncryptedData')[0]?.textContent?.trim();
    const expiry=result?.getElementsByTagNameNS('*','Expiration')[0]?.textContent?.trim();
    if(!cookie||!expiry||!Number.isFinite(Date.parse(expiry))) throw Error('No valid anonymous FE3 cookie');
    return {status:'cookie-received',expires:expiry,packageLinksResolved:false};
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={productId,endpoints,packageType,parseCatalog,parseManifest,cookieEnvelope};return;}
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
    shadow.innerHTML='<style>button,select{font:14px Arial;padding:10px;border:1px solid #aaa;border-radius:8px}button{background:#0067c0;color:white;cursor:pointer}button:disabled{opacity:.6}section{width:min(560px,85vw);max-height:65vh;overflow:auto;background:#fff;color:#111;border:1px solid #999;padding:14px;border-radius:10px;box-shadow:0 4px 24px #0004;font:14px Arial}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12px monospace}a{color:#005ca8;overflow-wrap:anywhere}section[hidden]{display:none}</style><button id="toggle">בדיקת התקנה אופליין</button><section hidden><strong>Catalog POC 0.1.1</strong><p>בדיקת מידע בלבד – לא נוצר EXE.</p><label>שוק <select><option>US</option><option>IL</option></select></label> <button id="check">בדוק חבילות</button><pre></pre><div id="links"></div></section>';
    const section=shadow.querySelector('section'),check=shadow.querySelector('#check'),out=shadow.querySelector('pre'),links=shadow.querySelector('#links');
    shadow.querySelector('#toggle').onclick=()=>{section.hidden=!section.hidden;};
    check.onclick=async()=>{
      check.disabled=true;out.textContent='Checking Microsoft endpoints…';links.replaceChildren();
      try{
        const urls=endpoints(id,shadow.querySelector('select').value);
        const r=await Promise.allSettled([getJSON(urls.catalog).then(parseCatalog),getJSON(urls.manifest).then(parseManifest),probeFE3()]);
        if(!host.isConnected||current!==id)return;
        const value=x=>x.status==='fulfilled'?x.value:{error:String(x.reason)};
        out.textContent=JSON.stringify({productId:id,offlineStatus:'unverified',catalog:value(r[0]),installers:value(r[1]),fe3:value(r[2])},null,2);
        if(r[1].status==='fulfilled')for(const item of r[1].value){
          if(item.kind!=='win32')continue;
          const a=document.createElement('a');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Original '+item.type+' ('+(item.architecture||'unknown arch')+') – offline and hash not verified';links.append(a,document.createElement('br'));
        }
      }catch(e){out.textContent=String(e);}finally{check.disabled=false;}
    };
    document.documentElement.append(host);
  }
  setInterval(refresh,700);refresh();
})();
