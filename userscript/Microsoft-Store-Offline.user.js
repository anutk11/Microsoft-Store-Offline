// ==UserScript==
// @name         StorePack Offline
// @namespace    ms-store-offline
// @version      0.5.49
// @description  Independent installer builder for compatible Microsoft Store packages. Windows enforces trust and licensing.
// @match        https://apps.microsoft.com/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @connect      displaycatalog.mp.microsoft.com
// @connect      storeedgefd.dsx.mp.microsoft.com
// @connect      fe3.delivery.mp.microsoft.com
// @connect      fe3cr.delivery.mp.microsoft.com
// @connect      delivery.mp.microsoft.com
// @connect      download.windowsupdate.com
// @connect      api.github.com
// @connect      raw.githubusercontent.com
// @noframes
// ==/UserScript==
/*
MIT License

Copyright (c) 2026 anutk11

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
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
  const marketLocales=Object.freeze({US:'en-US',IL:'he-IL',GB:'en-GB',CA:'en-CA',AU:'en-AU',DE:'de-DE',FR:'fr-FR'});
  function marketLanguages(market){
    need(Object.hasOwn(marketLocales,market),'Unsupported market');
    return [...new Set([marketLocales[market],'en-US','en'])];
  }
  function endpoints(id, market = 'US') {
    if (!validId(id) || !Object.hasOwn(marketLocales,market)) throw Error('Invalid product or market');
    return {
      catalog: 'https://displaycatalog.mp.microsoft.com/v7.0/products/'+id+'?fieldsTemplate=Details&market='+market+'&languages='+encodeURIComponent([...marketLanguages(market).filter(x=>x!=='en'),'neutral'].join(','))+'&catalogIds=4',
      edgeCatalog: 'https://storeedgefd.dsx.mp.microsoft.com/v9.0/products/'+id+'?market='+market+'&locale='+encodeURIComponent(marketLocales[market].toLowerCase())+'&deviceFamily=Windows.Desktop',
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
  const FE3_SECURED='https://fe3cr.delivery.mp.microsoft.com/ClientWebService/client.asmx/secured';
  const WU='http://www.microsoft.com/SoftwareDistribution/Server/ClientWebService';
  const xmlEscape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  function cookieEnvelope(uuid, now) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uuid) || !Number.isFinite(Date.parse(now))) throw Error('Invalid SOAP parameters');
    const created=new Date(now).toISOString(), expires=new Date(Date.parse(created)+300000).toISOString();
    return '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://www.w3.org/2005/08/addressing"><s:Header>'+
      '<a:Action s:mustUnderstand="1">'+WU+'/GetCookie</a:Action><a:MessageID>urn:uuid:'+xmlEscape(uuid)+'</a:MessageID><a:To s:mustUnderstand="1">'+FE3+'</a:To>'+
      '<o:Security s:mustUnderstand="1" xmlns:o="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><u:Timestamp xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"><u:Created>'+created+'</u:Created><u:Expires>'+expires+'</u:Expires></u:Timestamp>'+
      '<WindowsUpdateTicketsToken xmlns="http://schemas.microsoft.com/msus/2014/10/WindowsUpdateAuthorization" xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd" u:id="ClientMSA"><TicketType Name="MSA" Version="1.0" Policy="MBI_SSL"><User/></TicketType></WindowsUpdateTicketsToken></o:Security></s:Header>'+
      '<s:Body><GetCookie xmlns="'+WU+'"><oldCookie/><lastChange>2015-10-21T17:01:07.1472913Z</lastChange><currentTime>'+created+'</currentTime><protocolVersion>1.40</protocolVersion></GetCookie></s:Body></s:Envelope>';
  }
  function soapFaultCode(raw){
    if(typeof raw!=='string'||raw.length>1024*1024||/<!DOCTYPE|<!ENTITY/i.test(raw)||typeof DOMParser==='undefined')return '';
    try{
      const d=new DOMParser().parseFromString(raw,'application/xml');
      if(d.getElementsByTagNameNS('*','parsererror').length)return '';
      const fault=d.getElementsByTagNameNS('http://www.w3.org/2003/05/soap-envelope','Fault')[0];
      if(!fault)return '';
      const values=Array.from(fault.getElementsByTagNameNS('http://www.w3.org/2003/05/soap-envelope','Value')).slice(0,3).map(n=>n.textContent.trim()).filter(v=>/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(v));
      return values.join('/');
    }catch{return '';}
  }
  function requestText(url, method='GET', data, contentType, cancelled=()=>false, request=GM_xmlhttpRequest) {
    return new Promise((resolve,reject)=>{
      if(cancelled()){reject(Error('Download cancelled'));return;}
      let handle,settled=false,abortPending=false,timer,poll;
      const abort=()=>{try{handle?.abort();}catch{}};
      const finish=(error,value,abortRequest=false)=>{
        if(settled)return;settled=true;clearTimeout(timer);clearInterval(poll);
        if(error)reject(error);else resolve(value);
        if(abortRequest){abortPending=true;abort();}
      };
      const stop=message=>finish(Error(cancelled()?'Download cancelled':message),undefined,true);
      timer=setTimeout(()=>{if(!cancelled())netFailed(null,url);stop('Request timed out');},25000);
      poll=setInterval(()=>{if(cancelled())stop('Download cancelled');},50);
      try{handle=request({method,url,data,anonymous:true,timeout:20000,headers:contentType?{'Content-Type':contentType}:{Accept:'application/json'},onload:r=>{
        if(settled)return;
        if(cancelled()){stop('Download cancelled');return;}
        try{
          if(new URL(r.finalUrl||url).origin!==new URL(url).origin){netFailed(r,url);throw Error('Unexpected redirect');}
          if(r.status<200||r.status>=300){netFailed(r,url);const fault=contentType?.startsWith('application/soap+xml')?soapFaultCode(r.responseText):'';throw Error('HTTP '+r.status+(fault?' (SOAP '+fault+')':''));}
          if(typeof r.responseText!=='string'||r.responseText.length>16*1024*1024)throw Error('Invalid or oversized metadata');
          // Neither JSON nor SOAP: a block or sign-in page was delivered as data.
          if(isWebPage(r.responseText)){netFailed(r,url);throw Error('Web page received instead of service data');}
          netWorked(url);
          finish(null,r.responseText);
        }catch(e){finish(e);}
      },onerror:r=>{if(!settled&&!cancelled())netFailed(r,url);stop('Network error'+(/^[A-Z0-9_]{1,64}$/.test(r?.diagnosticCode||'')?' ('+r.diagnosticCode+')':''));},ontimeout:()=>{if(!settled&&!cancelled())netFailed(null,url);stop('Request timed out');},onabort:()=>finish(Error(cancelled()?'Download cancelled':'Request aborted'))});}
      catch{stop('Metadata request failed');}
      if(abortPending)abort();
    });
  }
  async function getJSON(url){return JSON.parse(await requestText(url));}

  // Session-only network observations for plain-language explanations. Only a
  // host name, a status number and a known failure class are kept: never URLs,
  // headers, page text, cookies or raw error strings.
  const netLog={ok:new Set(),bad:new Map()};
  const FILTER_HOSTS=Object.freeze(['displaycatalog.mp.microsoft.com','storeedgefd.dsx.mp.microsoft.com','fe3.delivery.mp.microsoft.com','fe3cr.delivery.mp.microsoft.com','*.dl.delivery.mp.microsoft.com','*.download.windowsupdate.com']);
  const FILTER_VENDORS=[[/netfree|נטפרי/i,'NetFree','נטפרי'],[/\betrog\b|אתרוג/i,'Etrog','אתרוג'],[/\brimon\b|אינטרנט רימון/i,'Rimon','רימון'],[/fortiguard|fortinet/i,'FortiGuard','FortiGuard'],[/zscaler/i,'Zscaler','Zscaler'],[/opendns|cisco umbrella/i,'Cisco Umbrella','Cisco Umbrella'],[/sophos/i,'Sophos','Sophos']];
  function netReset(){netLog.ok.clear();netLog.bad.clear();}
  function netKey(url){try{const u=new URL(url);return u.protocol+'//'+u.hostname;}catch{return '';}}
  function isWebPage(text){return typeof text==='string'&&/^\s*(?:<!doctype html|<html)/i.test(text.slice(0,256));}
  function filterVendor(value){return FILTER_VENDORS.find(([pattern])=>pattern.test(String(value||'').slice(0,65536)))?.[1]||null;}
  function classifyNetwork(r,url,extra={}){
    const status=Number.isInteger(r?.status)?r.status:0,key=netKey(url);
    let finalKey='';
    if(r?.finalUrl)finalKey=netKey(r.finalUrl);
    const moved=!!finalKey&&new URL(finalKey).hostname!==new URL(key).hostname;
    let text='';
    try{text=typeof r?.responseText==='string'?r.responseText:'';}catch{}
    const page=isWebPage(text)||/(?:^|\n)\s*content-type:\s*text\/html/i.test(String(r?.responseHeaders||''));
    const vendor=(moved?filterVendor(finalKey):null)||(page?filterVendor(text):null);
    const detail=rangeNetworkDetail({status,diagnosticCode:r?.diagnosticCode,error:r?.error,statusText:r?.statusText,message:r?.message},url);
    const at=(kind)=>({kind,status,vendor});
    // A vendor name, a nonstandard block status, or a web page delivered with
    // success in place of data is direct evidence. An HTML 403 alone is not:
    // Microsoft's own delivery servers also send one.
    if(vendor||[407,418,451].includes(status)||(page&&status>=200&&status<300))return at('blocked');
    if(/ERR_BLOCKED_BY/.test(detail))return at('blocked');
    if(/permission denied/.test(detail))return at('permission');
    if(/ERR_INTERNET_DISCONNECTED/.test(detail))return at('offline');
    if(/ERR_CERT_COMMON_NAME_INVALID|ERR_TLS_CERT_ALTNAME_INVALID/.test(detail))return at('hostname');
    if(/ERR_CERT_|UNABLE_TO_GET_ISSUER_CERT_LOCALLY/.test(detail))return at('certificate');
    if(moved||/; redirect$/.test(detail))return at('redirected');
    if(extra.range&&status===200)return at('partial');
    if(status===404||status===410)return at('missing');
    if(status===401||status===403)return at('denied');
    if(status===408||status===429||status>=500)return at('busy');
    return at('unreachable');
  }
  function netFailed(r,url,extra={}){
    const key=netKey(url);if(!key)return;
    netLog.bad.set(key,{...classifyNetwork(r,url,extra),payload:!!extra.range,httpAvailable:!!extra.httpAvailable});
  }
  function netWorked(url){const key=netKey(url);if(key){netLog.ok.add(key);netLog.bad.delete(key);}}
  function netSummary(){
    return {answered:[...netLog.ok].map(k=>new URL(k).hostname).sort(),failed:[...netLog.bad].map(([k,v])=>({host:new URL(k).hostname,scheme:new URL(k).protocol.slice(0,-1),kind:v.kind,status:v.status,filter:v.vendor}))};
  }
  // Text the person can send to a filtering provider. It requests access to
  // Microsoft's servers; it never suggests bypassing or removing the filter.
  function filterRequestText(found,lang='he'){
    const lines=found.hosts.length?found.hosts:['Microsoft Store'];
    if(lang==='en')return ['Hello,','I am downloading an app installer directly from Microsoft\'s official servers, and the filter appears to interrupt it.','Please open these addresses (installation files and app details only, no web pages):',...FILTER_HOSTS.map(h=>'- '+h),'','Addresses that failed for me: '+lines.join(', ')+(found.status?' (HTTP '+found.status+')':''),'Please also allow partial downloads (HTTP Range) and leave the files unmodified, because their digital fingerprint is checked.','Thank you.'].join('\n');
    return ['שלום,','אני מוריד קובץ התקנה של אפליקציה ישירות מהשרתים הרשמיים של מיקרוסופט, ונראה שהסינון עוצר את ההורדה.','אבקש לפתוח את הכתובות הבאות (קבצי התקנה ופרטי אפליקציות בלבד, ללא דפי גלישה):',...FILTER_HOSTS.map(h=>'- '+h),'','הכתובות שנכשלו אצלי: '+lines.join(', ')+(found.status?' (HTTP '+found.status+')':''),'אבקש גם לאפשר הורדה בחלקים (HTTP Range) ולא לשנות את הקבצים, משום שהכלי בודק את טביעת האצבע הדיגיטלית שלהם.','תודה רבה.'].join('\n');
  }
  function explainFailure(message,lang='he',options={}){
    const L=(he,en)=>lang==='en'?en:he,msg=String(message||''),online=options.online!==false;
    const bad=[...netLog.bad].map(([k,v])=>({...v,host:new URL(k).hostname}));
    const of=kind=>bad.filter(x=>x.kind===kind);
    const card=(kind,title,text,steps,rows=[],more={})=>({kind,title,text,steps,hosts:[...new Set(rows.map(x=>x.host))],status:rows.find(x=>x.status)?.status||0,filter:false,retry:true,...more});
    const ask=L('לחצו על "העתקת בקשה לספק הסינון" ושלחו את הטקסט לספק הסינון שלכם.','Choose "Copy request for the filtering provider" and send the text to your provider.');
    const again=L('אחרי שהכתובות ייפתחו, לחצו על "ניסיון חוזר".','Once the addresses are open, choose "Try again".');
    if(/Download cancelled/.test(msg))return card('cancelled',L('הפעולה בוטלה','Cancelled'),L('לא נשמר קובץ חדש.','No new file was saved.'),[]);
    if(!online||of('offline').length)return card('offline',L('אין חיבור לאינטרנט','No internet connection'),L('המחשב הזה צריך אינטרנט כדי להוריד את האפליקציה. רק המחשב שבו תתקינו יכול להיות מנותק.','This PC needs internet to download the app. Only the PC you install on can be disconnected.'),[L('בדקו שהאינטרנט עובד ונסו שוב.','Check the connection and try again.')]);
    if(/SHA-256 mismatch|differ from inspected|not a ZIP|ZIP local header|HTTPS probe/.test(msg)&&!of('blocked').length)return card('modified',L('הקובץ השתנה בדרך','The file changed on the way'),L('הקובץ שהגיע אינו זהה לקובץ המקורי של מיקרוסופט, ולכן לא נשמר. סינון שסורק או משנה קבצים עלול לגרום לכך, וגם תקלה בהורדה.','The received file is not identical to Microsoft\'s original, so it was not saved. A filter that scans or changes files can cause this, and so can a download fault.'),[L('נסו שוב פעם אחת.','Try once more.'),L('אם זה חוזר: ','If it repeats: ')+ask],bad.filter(x=>x.payload),{filter:true});
    let rows=of('blocked');
    if(rows.length){
      const known=FILTER_VENDORS.find(v=>v[1]===rows.find(x=>x.vendor)?.vendor),name=known?L(known[2],known[1]):'';
      return card('blocked',name?L('הסינון של '+name+' חסם את ההורדה','The '+name+' filter blocked the download'):L('סינון האינטרנט חסם את ההורדה','An internet filter blocked the download'),
        L('במקום נתונים ממיקרוסופט התקבלה תשובת חסימה. האפליקציה והמחשב שלכם תקינים; צריך רק שספק הסינון יפתח את הכתובות.','A block response arrived instead of Microsoft\'s data. Your app and PC are fine; the filtering provider only needs to open the addresses.'),[ask,again],rows,{filter:true});
    }
    rows=of('permission');
    if(rows.length)return card('permission',L('הדפדפן לא קיבל אישור להתחבר','The browser was not allowed to connect'),L('התוסף שמריץ את הכלי חסם את הגישה לשרת של מיקרוסופט. זו אינה חסימת סינון.','The extension running this tool blocked access to a Microsoft server. This is not an internet filter.'),[L('אם נפתח חלון של Tampermonkey, בחרו לאשר תמיד את הכתובת של מיקרוסופט.','If a Tampermonkey window opens, always allow the Microsoft address.'),L('לאחר מכן לחצו על "ניסיון חוזר".','Then choose "Try again".')],rows);
    rows=of('certificate');
    if(rows.length)return card('certificate',L('חסר אישור אבטחה של הסינון','The filter\'s security certificate is missing'),L('הדפדפן אינו מזהה את מי שענה במקום מיקרוסופט. זה קורה בדרך כלל כשתעודת האבטחה של ספק הסינון אינה מותקנת במחשב. ייתכן גם שהשעון במחשב שגוי.','The browser does not recognize who answered in place of Microsoft. This usually means the filtering provider\'s security certificate is not installed. The PC clock may also be wrong.'),[L('בדקו שהתאריך והשעה במחשב נכונים.','Check that the PC date and time are correct.'),L('התקינו את תעודת האבטחה לפי ההוראות באתר של ספק הסינון שלכם.','Install the security certificate using your filtering provider\'s instructions.'),L('סגרו את הדפדפן, פתחו אותו ונסו שוב.','Close and reopen the browser, then try again.')],rows,{filter:true});
    rows=of('partial');
    if(rows.length)return card('partial',L('הסינון אינו מאפשר הורדה בחלקים','The filter does not allow partial downloads'),L('הכלי מוריד קבצים גדולים בחלקים קטנים. משהו בדרך, לרוב סינון או שרת מתווך, שולח את כל הקובץ בבת אחת.','Large files are downloaded in small parts. Something on the way, usually a filter or proxy, sends the whole file at once.'),[ask,again],rows,{filter:true});
    rows=of('redirected');
    if(rows.length)return card('redirected',L('החיבור הופנה לכתובת אחרת','The connection was sent elsewhere'),L('במקום להגיע למיקרוסופט, החיבור הופנה לאתר אחר. כך פועלים בדרך כלל דף חסימה של סינון או דף כניסה לרשת אלחוטית.','Instead of reaching Microsoft, the connection was sent to another site. A filter\'s block page or a Wi-Fi sign-in page usually works this way.'),[L('ברשת אלחוטית ציבורית: פתחו אתר כלשהו והשלימו את הכניסה לרשת.','On public Wi-Fi: open any site and complete the sign-in.'),ask,again],rows,{filter:true});
    rows=bad.filter(x=>x.httpAvailable&&['hostname','unreachable'].includes(x.kind));
    if(rows.length&&!options.httpAllowed&&netLog.ok.size)return card('http',L('צריך אישור לדרך הורדה נוספת','Another download route needs your approval'),L('השרת המאובטח של מיקרוסופט לא ענה כראוי. מיקרוסופט מפרסמת גם כתובת רגילה (HTTP) לאותו קובץ. התוכן בדרך זו אינו מוצפן, אבל הכלי משווה את הקובץ לטביעת האצבע המקורית ודוחה כל שינוי.','Microsoft\'s secure server did not answer properly. Microsoft also publishes a plain address (HTTP) for the same file. Content is not encrypted on the way, but the file is compared with its original fingerprint and any change is rejected.'),[],rows,{action:'http',actionLabel:L('אישור והמשך','Approve and continue')});
    if(/Windows MinVersion [\d.]+ exceeds target/.test(msg))return card('windows',L('האפליקציה דורשת Windows חדש יותר','The app needs a newer Windows'),L('הגרסה הזו אינה מתאימה לגרסת Windows שנבחרה.','This version does not support the selected Windows version.'),[L('פתחו את "הגדרות מתקדמות" ובדקו שגרסת Windows של המחשב שבו תתקינו נכונה.','Open "Advanced settings" and check the Windows version of the PC you will install on.'),L('אפשר גם לבחור גרסה ישנה יותר של האפליקציה.','You can also choose an older version of the app.')]);
    if(/Missing, conflicting, or cyclic/.test(msg)&&!bad.some(x=>x.payload&&x.kind!=='missing'))return card('dependencies',L('חסר רכיב שהאפליקציה צריכה','A component the app needs is missing'),L('מיקרוסופט לא סיפקה את כל רכיבי העזר לגרסה הזו, ולכן קובץ ההתקנה לא היה עובד.','Microsoft did not supply every support component for this version, so the installer would not work.'),[L('לחצו על "בחירת גרסה אחרת" ונסו גרסה נוספת.','Choose "Pick another version" and try a different one.')]);
    if(/not included in this build/.test(msg))return card('build',L('הותקן קובץ חלקי של הכלי','An incomplete copy of this tool is installed'),L('בעותק הזה חסר מנוע ההתקנה. צריך להתקין את הקובץ המוכן ולא את קוד המקור.','This copy has no installer engine. Install the ready-made file rather than the source code.'),[],[],{retry:false});
    if(of('missing').some(x=>!x.payload)&&/HTTP 404/.test(msg))return card('notfound',L('האפליקציה לא נמצאה בחנות של הארץ הזו','The app is not in this country\'s Store'),L('מיקרוסופט אינה מציגה את האפליקציה בארץ החנות שנבחרה, או שהיא הוסרה.','Microsoft does not list the app in the selected Store country, or it was removed.'),[L('פתחו את "הגדרות מתקדמות", שנו את ארץ החנות ונסו שוב.','Open "Advanced settings", change the Store country and try again.')]);
    rows=of('busy');
    if(rows.length)return card('busy',L('השרת של מיקרוסופט עמוס כרגע','Microsoft\'s server is busy'),L('השרת ביקש לנסות מאוחר יותר. בדרך כלל זה עובר מעצמו.','The server asked to try later. This usually resolves itself.'),[L('חכו כמה דקות ונסו שוב.','Wait a few minutes and try again.')],rows);
    rows=of('unreachable').concat(of('hostname'));
    if(rows.length){
      const some=netLog.ok.size>0;
      return card('unreachable',some?L('ייתכן שסינון האינטרנט עוצר חלק מההורדה','An internet filter may be stopping part of the download'):L('אין תשובה מהשרתים של מיקרוסופט','Microsoft\'s servers did not answer'),
        some?L('חלק מהשרתים של מיקרוסופט ענו וחלק לא. זה סימן אופייני לסינון, אבל ייתכן שמדובר בתקלה זמנית או בחומת אש.','Some Microsoft servers answered and others did not. That is typical of a filter, but it may be a temporary fault or a firewall.')
          :L('אף שרת לא ענה. ייתכן שהאינטרנט מנותק, שהסינון חוסם את החנות, או שחומת אש מונעת חיבור.','No server answered. The internet may be down, a filter may block the Store, or a firewall may prevent the connection.'),
        [L('נסו שוב בעוד דקה.','Try again in a minute.'),L('אם יש לכם סינון: ','If you use a filter: ')+ask],rows,{filter:true});
    }
    rows=of('denied');
    if(rows.length)return card('denied',L('השרת סירב למסור את הקובץ','The server refused to provide the file'),L('ייתכן שהקישור הזמני של מיקרוסופט פג, או שסינון חסם אותו.','Microsoft\'s temporary link may have expired, or a filter blocked it.'),[L('לחצו על "ניסיון חוזר" כדי לקבל קישור חדש.','Choose "Try again" to get a fresh link.'),L('אם זה חוזר ויש לכם סינון: ','If it repeats and you use a filter: ')+ask],rows,{filter:true});
    if(/QuotaExceeded|disk full|no space/i.test(msg))return card('disk',L('אין מספיק מקום פנוי','Not enough free space'),L('לא ניתן לשמור את הקובץ במקום שנבחר.','The file cannot be saved in the chosen location.'),[L('פנו מקום או בחרו כונן אחר.','Free some space or choose another drive.')]);
    if(/save picker|showSaveFilePicker|browser cannot/i.test(msg))return card('browser',L('הדפדפן הזה אינו נתמך','This browser is not supported'),L('שמירת קבצים גדולים עובדת ב-Chrome וב-Edge.','Saving large files works in Chrome and Edge.'),[L('פתחו את הדף ב-Chrome או ב-Edge ונסו שם.','Open this page in Chrome or Edge.')],[],{retry:false});
    return card('other',L('משהו לא הסתדר','Something went wrong'),L('הפעולה נעצרה כדי לא ליצור קובץ פגום.','The process stopped to avoid creating a damaged file.'),[L('נסו שוב. אם זה חוזר, פתחו את "פרטים טכניים", העתיקו את הדוח ושלחו אותו לתמיכה.','Try again. If it repeats, open "Technical details", copy the report and send it for support.')]);
  }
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
  function edgeCategories(body){
    const skus=body?.Payload?.Skus;
    need(Array.isArray(skus),'Unexpected StoreEdge product schema');
    const out=new Set();
    for(const sku of skus){
      let d=sku?.FulfillmentData;
      if(typeof d==='string'){try{d=JSON.parse(d);}catch{continue;}}
      if(guid(d?.WuCategoryId))out.add(d.WuCategoryId.toLowerCase());
    }
    return [...out];
  }
  function catalogFamilies(body,source){
    const entries=source==='DisplayCatalog'
      ?arr(body?.Product?.DisplaySkuAvailabilities).map(x=>x?.Sku?.Properties?.FulfillmentData)
      :arr(body?.Payload?.Skus).map(x=>x?.FulfillmentData);
    const out=new Set();
    for(let d of entries){
      if(typeof d==='string'){try{d=JSON.parse(d);}catch{continue;}}
      if(!guid(d?.WuCategoryId)||typeof d.PackageFamilyName!=='string')continue;
      if(/^[A-Za-z0-9.-]{3,50}_[a-hj-km-np-tv-z0-9]{13}$/i.test(d.PackageFamilyName))out.add(d.PackageFamilyName.toLowerCase());
    }
    return [...out];
  }
  function selectProductBinding(id,families){
    const known=knownProductFamily(id);
    if(families.length>1)return {family:null,source:'ambiguous'};
    if(families.length===1){
      if(known&&families[0]!==known.toLowerCase()+'_8wekyb3d8bbwe')return {family:null,source:'conflict'};
      return {family:families[0],source:'catalog'};
    }
    return {family:known?known+'_8wekyb3d8bbwe':null,source:known?'tested':'unknown'};
  }
  function matchesFamily(full,expected){
    if(!validFullName(full))return false;
    const [name,,,,publisher]=full.split('_');
    return expected.includes('_')?(name+'_'+publisher).toLowerCase()===expected.toLowerCase():name.toLowerCase()===expected.toLowerCase();
  }
  function safeDisplayName(value){
    const name=typeof value==='string'?value.trim():'';
    return name&&!/^ms-resource:/i.test(name)&&name.length<=256&&enc.encode(name).length<=512&&!/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(name)?name:'';
  }
  function catalogTitle(body,source){
    const p=source==='DisplayCatalog'?body?.Product:body?.Payload;
    return arr(p?.LocalizedProperties).map(x=>safeDisplayName(x?.ProductTitle)).find(Boolean)||safeDisplayName(p?.Title)||safeDisplayName(p?.ProductTitle);
  }
  function namedPlan(plan,catalog,expected){
    // Catalog labels are untrusted display metadata, never an identity proof.
    return expected&&matchesFamily(plan.main.file.identifier,expected)&&safeDisplayName(catalog)
      ?{...plan,displayName:safeDisplayName(catalog)}:plan;
  }
  function installerFileName(item,arch){
    const [identity,version]=item.identity.split('_');
    const label=(safeDisplayName(item.displayName)||identity).replace(/[<>:"/\\|?*]/g,'-').replace(/^[. ]+|[. ]+$/g,'').slice(0,80).replace(/[. ]+$/g,'')||identity;
    return label+'-'+version+'-'+arch+'.exe';
  }
  async function discoverCatalog(id,market,fetchJSON=getJSON){
    const urls=endpoints(id,market),errors=[];
    try{
      const body=await fetchJSON(urls.catalog),categories=catalogCategories(body),packages=parseCatalog(body);
      if(categories.length)return {source:'DisplayCatalog',categories,packages,errors,families:catalogFamilies(body,'DisplayCatalog'),title:catalogTitle(body,'DisplayCatalog'),publisher:catalogPublisher(body,'DisplayCatalog')};
      errors.push('DisplayCatalog: no package category');
    }catch(e){errors.push('DisplayCatalog: '+e.message);}
    try{
      const body=await fetchJSON(urls.edgeCatalog),categories=edgeCategories(body);
      return {source:'StoreEdge products',categories,packages:[],errors,families:catalogFamilies(body,'StoreEdge'),title:catalogTitle(body,'StoreEdge'),publisher:catalogPublisher(body,'StoreEdge')};
    }catch(e){errors.push('StoreEdge products: '+e.message);}
    throw Error(errors.join('; '));
  }
  const BASELINE=[1,2,3,10,11,17,19,2359974,2359977,5143990,5169043,5169044,5169047,8788830,8806526,9125350,9154769,10809856,23110993,23110994,23110995,23110996,23110999,23111000,23111001,23111002,23111003,23111004,24513870,28880263,30077688,30486944,59830006,59830007,59830008,60484010,62450018,62450019,62450020,98959022,98959023,98959024,98959025,98959026,105939029,105995585,106017178,107825194,117765322,129905029,130040030,130040031,130040032,130040033,133399034,138372035,138372036,139536037,139536038,139536039,139536040,142045136,158941041,158941042,158941043,158941044,159776047,160733048,160733049,160733050,160733051,160733055,160733056,161870057,161870058,161870059];
  // Local browser hints only; no extra network requests or fingerprint storage.
  function architectureHint(platform,hints={},ua=''){
    if(platform&&platform.toLowerCase()!=='windows' || !platform&&!/\bWindows NT\b/i.test(ua))return {arch:'x64',source:'default'};
    const a=String(hints.architecture||'').toLowerCase(),b=String(hints.bitness||'');
    if((a==='arm'&&b==='64')||a==='arm64'||a==='aarch64')return {arch:'arm64',source:'hints'};
    if(a==='x86'&&b==='64')return {arch:'x64',source:'hints'};
    // WOW64 confirms 64-bit Windows, but does not distinguish emulated x86 on ARM.
    if(a==='x86'&&hints.wow64===true)return {arch:'x64',source:'estimated'};
    if(a==='x86'&&b==='32'&&hints.wow64===false)return {arch:'x86',source:'hints'};
    if(/\b(?:ARM64|AArch64)\b/i.test(ua))return {arch:'arm64',source:'estimated'};
    if(/\b(?:Win64|WOW64|x64|AMD64)\b/i.test(ua))return {arch:'x64',source:'estimated'};
    // Reduced UA strings can conceal actual CPU architecture. Never infer
    // 32-bit Windows from an ambiguous user-agent string.
    return {arch:'x64',source:'default'};
  }
  async function detectTargetArchitecture(nav,timeout=1000){
    const data=nav?.userAgentData,ua=String(nav?.userAgent||''),platform=String(data?.platform||'');
    let timer;
    try{
      if(typeof data?.getHighEntropyValues==='function'){
        const hints=await Promise.race([data.getHighEntropyValues(['architecture','bitness','wow64']),new Promise(resolve=>{timer=setTimeout(()=>resolve({}),timeout);})]);
        return architectureHint(platform,hints||{},ua);
      }
    }catch{}finally{clearTimeout(timer);}
    return architectureHint(platform,{},ua);
  }
  let manualTargetArch=null;
  function targetProfile(market,arch='x64',os='10.0.26100.0'){
    need(Object.hasOwn(marketLocales,market),'Unsupported market');
    need(['x64','x86','arm64'].includes(arch),'Invalid target architecture');
    version(os);
    const language=marketLocales[market];
    return {market,arch,os,language,languages:marketLanguages(market)};
  }
  function deviceAttributes(market,arch='x64',os='10.0.26100.0'){
    const profile=targetProfile(market,arch,os);
    const architecture={x64:'AMD64',x86:'x86',arm64:'ARM64'}[profile.arch];
    return ['App=WU_STORE','AppVer=0.0.0.0','DeviceFamily=Windows.Desktop','OSArchitecture='+architecture,'OSVersion='+profile.os,'InstallationType=Client','FlightRing=Retail','IsFlightingEnabled=0','BranchReadinessLevel=CB','AttrDataVer=21','OSSkuId=48','InstallLanguage='+profile.language,'OSUILocale='+profile.language,'FlightContent=Mainline','UpdateManagementGroup=2'].join(';')+';';
  }
  function soapEnvelope(action,body,uuid,now,secured=false){
    if(!['SyncUpdates','GetExtendedUpdateInfo2'].includes(action))throw Error('Invalid action');
    const template=cookieEnvelope(uuid,now);
    const header=template.slice(0,template.indexOf('<s:Body>')).replace(WU+'/GetCookie',WU+'/'+action).replace(FE3+'</a:To>',(secured?FE3_SECURED:FE3)+'</a:To>');
    return header+'<s:Body><'+action+' xmlns="'+WU+'">'+body+'</'+action+'></s:Body></s:Envelope>';
  }
  function cookieXML(cookie){
    if(!cookie||!Number.isFinite(Date.parse(cookie.expires))||!cookie.data||cookie.data.length>65536)throw Error('Invalid FE3 cookie');
    return '<cookie><Expiration>'+xmlEscape(cookie.expires)+'</Expiration><EncryptedData>'+xmlEscape(cookie.data)+'</EncryptedData></cookie>';
  }
  function tags(name,values,inner){return '<'+name+'>'+values.map(v=>'<'+inner+'>'+xmlEscape(v)+'</'+inner+'>').join('')+'</'+name+'>';}
  function syncEnvelope(category,cookie,market,uuid,now,arch='x64',os='10.0.26100.0'){
    if(!guid(category))throw Error('Invalid category');
    const profile=targetProfile(market,arch,os),attrs=deviceAttributes(market,arch,os);
    const body=cookieXML(cookie)+'<parameters><ExpressQuery>false</ExpressQuery>'+tags('InstalledNonLeafUpdateIDs',BASELINE,'int')+'<OtherCachedUpdateIDs/><SkipSoftwareSync>false</SkipSoftwareSync><NeedTwoGroupOutOfScopeUpdates>true</NeedTwoGroupOutOfScopeUpdates><FilterAppCategoryIds><CategoryIdentifier><Id>'+category+'</Id></CategoryIdentifier></FilterAppCategoryIds><TreatAppCategoryIdsAsInstalled>true</TreatAppCategoryIdsAsInstalled><AlsoPerformRegularSync>false</AlsoPerformRegularSync><ComputerSpec/><ExtendedUpdateInfoParameters>'+tags('XmlUpdateFragmentTypes',['Core','Extended','Published'],'XmlUpdateFragmentType')+tags('Locales',profile.languages,'string')+'</ExtendedUpdateInfoParameters>'+tags('ClientPreferredLanguages',profile.languages,'string')+'<ProductsParameters><SyncCurrentVersionOnly>false</SyncCurrentVersionOnly><DeviceAttributes>'+xmlEscape(attrs)+'</DeviceAttributes><CallerAttributes>Interactive=1;IsSeeker=0;</CallerAttributes><Products/></ProductsParameters></parameters>';
    return soapEnvelope('SyncUpdates',body,uuid,now);
  }
  function infoEnvelope(update,cookie,market,uuid,now,arch='x64',os='10.0.26100.0'){
    if(!guid(update.updateId)||!/^\d{1,10}$/.test(String(update.revision)))throw Error('Invalid revision');
    const body=cookieXML(cookie)+'<updateIDs><UpdateIdentity><UpdateID>'+update.updateId+'</UpdateID><RevisionNumber>'+update.revision+'</RevisionNumber></UpdateIdentity></updateIDs>'+tags('infoTypes',['FileUrl'],'XmlUpdateFragmentType')+'<deviceAttributes>'+xmlEscape(deviceAttributes(market,arch,os))+'</deviceAttributes>';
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
  function fileSha256(f,digest){
    const extra=childList(f,'AdditionalDigest').filter(n=>/^sha-?256$/i.test(n.getAttribute('Algorithm')||''));
    const values=extra.map(n=>digestKey(n.textContent.trim()));
    if(values.some(x=>x?.length!==64))return null;
    if(digest?.length===64){
      const alg=f.getAttribute('DigestAlgorithm');
      if(alg&&!/^sha-?256$/i.test(alg))return null;
      values.push(digest);
    }
    return new Set(values).size===1?values[0]:null;
  }
  // Only FE3 XML timestamps; never infer recency from filenames or version.
  function fe3Date(value){
    if(typeof value!=='string')return null;
    const m=value.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,7})?(Z|[+-]\d{2}:\d{2})?)?$/);
    if(!m)return null;
    const [,y,mo,d,h='00',mi='00',sec='00']=m;
    if(+y<1990||+y>2100||+mo<1||+mo>12||+d<1||+d>new Date(Date.UTC(+y,+mo,0)).getUTCDate()||+h>23||+mi>59||+sec>59)return null;
    const normalized=value.length===10?value+'T00:00:00Z':m[7]?value:value+'Z';
    const t=Date.parse(normalized);
    if(!Number.isFinite(t)||t>Date.now()+86400000)return null;
    return new Date(t).toISOString();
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
        const coreMeta=parseXML(core.get(id),true);
        const creationDate=fe3Date(direct(coreMeta.documentElement,'Properties')?.getAttribute('CreationDate')||first(coreMeta,'Properties')?.getAttribute('CreationDate'));
        for(const f of nodes(first(meta,'Files'),'File')){
          const name=f.getAttribute('FileName')||'',kind=packageType(name.split('.').pop()),digest=digestKey(f.getAttribute('Digest'));
          if(!['encrypted','msix'].includes(kind)||f.getAttribute('PatchingType')==='DynamicMetadata'||/^Abm_/i.test(name)||!digest)continue;
          const identifier=f.getAttribute('InstallerSpecificIdentifier')||packageIdentity;
          const architecture=identifier.match(/_(x64|x86|arm64|arm|neutral)_/i)?.[1]?.toLowerCase()||'unknown';
          const bytes=Number(f.getAttribute('Size'));
          const sha256=fileSha256(f,digest);
          files.push({updateId,revision,name,identifier,packageIdentity,architecture,kind,digest,sha256,creationDate,modifiedDate:fe3Date(f.getAttribute('Modified')),updateDate:creationDate||fe3Date(f.getAttribute('Modified')),size:Number.isSafeInteger(bytes)&&bytes>0?bytes:null});
        }
      }catch{warnings.push('Unparseable revision '+id);}
    }
    const c=first(result,'NewCookie');
    return {files,warnings,cookie:c?readCookie(c):null};
  }
  function safeCdn(s){
    const url=safeHttps(s);
    if(!url)return null;
    const parsed=new URL(url),host=parsed.hostname;
    if(parsed.port)return null;
    return host.endsWith('.delivery.mp.microsoft.com')||host.endsWith('.download.windowsupdate.com')?url:null;
  }
  // FE3 can advertise HTTP URLs. Upgrade only recognized Microsoft CDN hosts;
  // the actual download must still succeed over HTTPS. Never fall back to HTTP.
  function httpsCdnCandidate(raw){
    try{
      const u=new URL(raw);
      if(u.protocol==='http:'&&!u.port&&!u.username&&!u.password)u.protocol='https:';
      return safeCdn(u.href);
    }catch{return null;}
  }
  // Only exact HTTP payload URLs from the authenticated FE3 response, never
  // a downgrade of an HTTPS URL, and never used for SOAP/catalog requests.
  function originalHttpCdn(raw){
    try{
      const u=new URL(raw);
      if(u.protocol!=='http:'||u.username||u.password||u.port||u.hash)return null;
      if(!/^(?:[a-z0-9-]+\.)*dl\.delivery\.mp\.microsoft\.com$/.test(u.hostname))return null;
      if(!/^\/filestreamingservice\/files\/[a-z0-9-]+$/i.test(u.pathname))return null;
      return u.href;
    }catch{return null;}
  }
  function payloadUrl(file,allowHttp=false){
    if(allowHttp&&file.kind==='msix'&&/^[a-f0-9]{64}$/.test(file.sha256||'')){
      const original=originalHttpCdn(file.httpUrl);
      if(original)return original;
    }
    return safeCdn(file.url);
  }
  function parseLocations(raw){
    const d=parseXML(raw),r=first(d,'GetExtendedUpdateInfo2Result');
    if(!r)throw Error('Missing file-location result');
    return nodes(r,'FileLocation').map(n=>({digest:digestKey(val(n,'FileDigest')),url:httpsCdnCandidate(val(n,'Url')),httpUrl:originalHttpCdn(val(n,'Url'))})).filter(x=>x.digest&&x.url);
  }
  function matchLocations(files,locations,now=Date.now()){
    const byDigest=new Map(),httpByDigest=new Map();
    for(const loc of locations){
      const url=safeCdn(loc.url),digest=digestKey(loc.digest);
      if(!url||!digest)continue;
      const p=new URL(url).searchParams.get('P1');
      if(p&&/^\d+$/.test(p)&&Number(p)*1000<=now)continue;
      if(!byDigest.has(digest)||!loc.httpUrl)byDigest.set(digest,url);
      const original=originalHttpCdn(loc.httpUrl);
      if(original&&!urlExpired(original,now,0)&&!httpByDigest.has(digest))httpByDigest.set(digest,original);
    }
    return files.map(f=>({...f,url:f.kind==='msix'?byDigest.get(f.digest)||byDigest.get(f.sha256)||null:null,httpUrl:f.kind==='msix'&&/^[a-f0-9]{64}$/.test(f.sha256||'')?httpByDigest.get(f.digest)||httpByDigest.get(f.sha256)||null:null}));
  }
  async function resolveFE3(categories,market,arch='x64',os='10.0.26100.0'){
    targetProfile(market,arch,os);
    if(!categories.length)return {status:'no-category',files:[],warnings:[]};
    if(categories.length>4)throw Error('Too many categories; manual review required');
    const soap=async(url,body)=>requestText(url,'POST',body,'application/soap+xml; charset=utf-8');
    const uuid=()=>crypto.randomUUID(),now=()=>new Date().toISOString();
    const doc=parseXML(await soap(FE3,cookieEnvelope(uuid(),now())));
    let cookie=readCookie(first(doc,'GetCookieResult'));fe3SessionCookie=cookie;
    const files=[],warnings=[];
    for(const category of categories){
      const parsed=parseSync(await soap(FE3,syncEnvelope(category,cookie,market,uuid(),now(),arch,os)));
      if(parsed.cookie){cookie=parsed.cookie;fe3SessionCookie=cookie;}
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
          const locations=parseLocations(await soap(FE3_SECURED,infoEnvelope(group[0],cookie,market,uuid(),now(),arch,os)));
          files.push(...matchLocations(group,locations));
        }catch(e){warnings.push('Revision '+group[0].updateId+': '+e.message);files.push(...group.map(f=>({...f,url:null})));}
      }
    }
    const unique=[...new Map(files.map(f=>[f.updateId+':'+f.revision+':'+f.digest,f])).values()].map(f=>({...f,origin:{categories:[...categories],market,arch,os}}));
    return {status:unique.some(f=>f.url)?'candidate-links':'no-links',files:unique,warnings,offlineStatus:'unverified'};
  }

  // Dependency planning POC: bounded metadata reads, no package installation or signature claim.
  const zipLimit=4*1024*1024, manifestLimit=1024*1024;
  function need(ok,message){if(!ok)throw Error(message);}
  const dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
  const u16=(b,p)=>dv(b).getUint16(p,true),u32=(b,p)=>dv(b).getUint32(p,true);
  function u64(b,p){const v=dv(b).getBigUint64(p,true);need(v<=BigInt(Number.MAX_SAFE_INTEGER),'ZIP64 value exceeds safe range');return Number(v);}
  const textDecoder=new TextDecoder('utf-8',{fatal:true});
  function decodeZipText(decoder,bytes){
    try{return decoder.decode(bytes);}
    catch(e){if(e instanceof TypeError)throw Error('Invalid ZIP text encoding');throw e;}
  }
  const zipCrcTable=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=(i>>>1)^((i&1)?0xedb88320:0);return i>>>0;});
  function crc32(b){let c=0xffffffff;for(const x of b)c=(c>>>8)^zipCrcTable[(c^x)&255];return (c^0xffffffff)>>>0;}
  function validSpan(size,offset,length){need(Number.isSafeInteger(size)&&Number.isSafeInteger(offset)&&Number.isSafeInteger(length)&&offset>=0&&length>=0&&offset<=size&&length<=size-offset,'Invalid ZIP span');}
  // GM callbacks may supply an ArrayBuffer from another JS realm. Use the
  // intrinsic brand getter, not instanceof or a spoofable toString tag.
  const arrayBufferLength=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength').get;
  function rangeBytes(value,expected){
    let length;
    try{length=arrayBufferLength.call(value);}catch{throw Error('Range body is not an ArrayBuffer (expected '+expected+' bytes)');}
    need(length===expected,'Range body length mismatch: expected '+expected+' bytes, received '+length);
    try{return new Uint8Array(value);}catch{throw Error('Range body is detached or inaccessible');}
  }
  function rangeReply(response,start,end,total,originalHttp=null){
    need(response.status===206,'Server did not honor HTTP Range'+(Number.isInteger(response.status)&&response.status>=100&&response.status<=599?' (status '+response.status+')':''));
    need(originalHttp?originalHttpCdn(response.finalUrl)===originalHttp:!!safeCdn(response.finalUrl),'Unexpected range response host or redirect');
    const h=new Map();
    for(const line of String(response.responseHeaders||'').split(/\r?\n/)){
      const p=line.indexOf(':');if(p<0)continue;const k=line.slice(0,p).trim().toLowerCase();
      if(k==='content-range'||k==='content-encoding'){need(!h.has(k),'Duplicate range header');h.set(k,line.slice(p+1).trim());}
    }
    need(!h.has('content-encoding')||h.get('content-encoding').toLowerCase()==='identity','Encoded range response');
    const m=h.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
    need(m&&Number(m[1])===start&&Number(m[2])===end&&Number(m[3])===total,'Content-Range mismatch');
    return rangeBytes(response.response,end-start+1);
  }
  function rangeNetworkDetail(r,url){
    const u=new URL(url),bits=[u.protocol+'//'+u.hostname];
    if(Number.isInteger(r?.status)&&r.status>=0&&r.status<=599)bits.push('status '+r.status);
    // Do not print raw error text, signed URLs, headers or response bodies.
    const raw=[r?.diagnosticCode,r?.error,r?.statusText,r?.message].filter(x=>typeof x==='string').join(' ');
    const code=raw.match(/\b(?:ERR_[A-Z0-9_]{1,60}|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|ECONNRESET|ETIMEDOUT|ENOTFOUND)\b/)?.[0];
    if(/not allowed|permission|@connect|denied/i.test(raw))bits.push('permission denied');
    else if(/mixed.content/i.test(raw))bits.push('mixed content');
    else if(/redirect/i.test(raw))bits.push('redirect');
    else if(code)bits.push(code);
    else if(/certificate|ssl|tls/i.test(raw))bits.push('TLS error');
    else if(/failed to fetch|networkerror|network error/i.test(raw))bits.push('fetch failed');
    return bits.join('; ');
  }
  // Some GM implementations report an HTTP rejection through onerror
  // without readyState 2. Only an unambiguous response for this exact
  // request can trigger the existing bounded exact-revision renewal.
  function payloadNetworkError(prefix,r,url){
    const status=r?.status;
    if(status!=null&&(!Number.isInteger(status)||status<0||status>599))return prefix+' invalid network status';
    if([401,403,404,410].includes(status)&&r.finalUrl===url&&!r.redirected&&
       !r.error&&!r.message&&!r.diagnosticCode&&
       (!r.statusText||/^(?:Unauthorized|Forbidden|Not Found|Gone)$/i.test(r.statusText))){
      return 'Server did not honor HTTP Range (status '+status+')';
    }
    return prefix+' network error ('+rangeNetworkDetail(r,url)+')';
  }
  async function probePayload(file,allowHttp=false){
    const results=[];
    for(const mode of [false,...(allowHttp&&originalHttpCdn(file.httpUrl)?[true]:[])]){
      const url=payloadUrl(file,mode);
      if(!url)continue;
      const u=new URL(url),label=u.protocol+'//'+u.hostname;
      try{
        const n=Math.min(4,file.size),bytes=await rangeSource(file,{requests:1,bytes:n},mode).read(0,n);
        need(bytes.length>=4&&bytes[0]===80&&bytes[1]===75,'Response is not a ZIP header');
        results.push({transport:label,ok:true,detail:'HTTP 206; ZIP header received'});
      }catch(e){results.push({transport:label,ok:false,detail:e.message});}
    }
    return results;
  }
  function rangeSource(file,budget,allowHttp=false,cancelled=()=>false,request=GM_xmlhttpRequest){
    const url=payloadUrl(file,allowHttp),http=originalHttpCdn(url);
    need(file.kind==='msix'&&url&&Number.isSafeInteger(file.size)&&file.size>0,'Candidate has no usable payload URL or size');
    return {size:file.size,async read(offset,length){
      need(!cancelled(),'Download cancelled');
      validSpan(file.size,offset,length);need(length>0&&length<=zipLimit,'Range too large');
      need(budget.requests>0&&budget.bytes>=length,'Metadata budget exhausted');
      budget.requests--;budget.bytes-=length;
      return new Promise((resolve,reject)=>{
        let handle,stopped=false,abortPending=false,timer,poll;
        const cleanup=()=>{clearTimeout(timer);clearInterval(poll);};
        const abort=()=>{try{handle?.abort();}catch{}};
        const observe=r=>{if(!stopped&&!cancelled())netFailed(r,url,{range:true,httpAvailable:!http&&!!originalHttpCdn(file.httpUrl)});};
        const stop=msg=>{if(stopped)return;stopped=true;cleanup();abortPending=true;reject(Error(msg));abort();};
        timer=setTimeout(()=>{observe(null);stop('Range timeout ('+rangeNetworkDetail(null,url)+')');},25000);
        poll=setInterval(()=>{if(cancelled())stop('Download cancelled');},50);
        try{handle=request({method:'GET',url,anonymous:true,redirect:'error',timeout:20000,responseType:'arraybuffer',headers:{Range:'bytes='+offset+'-'+(offset+length-1),'Accept-Encoding':'identity'},
          onreadystatechange:r=>{if(r.readyState===2&&r.status>0&&r.status!==206){observe(r);stop('Server did not honor HTTP Range (status '+r.status+')');}},
          onprogress:r=>{if(r.loaded>length)stop('Oversized range response');},
          onload:r=>{
            if(stopped)return;
            if(cancelled()){stop('Download cancelled');return;}
            try{
              // Extension response wrappers need not enumerate their properties.
              const reply={status:r.status,finalUrl:r.finalUrl||(!http?url:null),responseHeaders:r.responseHeaders,response:r.response};
              const bytes=rangeReply(reply,offset,offset+length-1,file.size,http);
              netWorked(url);stopped=true;cleanup();resolve(bytes);
            }catch(e){if(r.status!==206)observe(r);stopped=true;cleanup();reject(e);}
          },
          onerror:r=>{observe(r);stop(payloadNetworkError('Range',r,url));},ontimeout:()=>{observe(null);stop('Range timeout');},onabort:()=>stop('Range aborted')});}catch(e){stop('Range request failed ('+rangeNetworkDetail(e,url)+')');}
        if(abortPending)abort();
      });
    }};
  }
  function subSource(source,offset,size){
    validSpan(source.size,offset,size);
    return {size,read(o,n){validSpan(size,o,n);return source.read(offset+o,n);}};
  }
  async function readExact(source,o,n){
    validSpan(source.size,o,n);need(n<=zipLimit,'ZIP read too large');
    if(!n)return new Uint8Array();
    const b=await source.read(o,n);need(b instanceof Uint8Array&&b.length===n,'Short ZIP read');return b;
  }
  function zip64Extra(extra,values){
    let p=0,found=null;
    while(p<extra.length){
      need(p+4<=extra.length,'Truncated ZIP extra');
      const id=u16(extra,p),n=u16(extra,p+2);p+=4;need(n<=extra.length-p,'Truncated ZIP extra payload');
      if(id===1){need(!found,'Duplicate ZIP64 extra');found=extra.subarray(p,p+n);}p+=n;
    }
    let q=0;return values.map(v=>{if(v!==0xffffffff)return v;need(found&&q+8<=found.length,'Missing ZIP64 extra value');const x=u64(found,q);q+=8;return x;});
  }
  async function zipDirectory(source){
    need(source.size>=22,'Not a ZIP archive');
    const n=Math.min(source.size,65557),tail=await readExact(source,source.size-n,n);
    let e=-1;
    for(let p=n-22;p>=0;p--)if(u32(tail,p)===0x06054b50&&p+22+u16(tail,p+20)===n){e=p;break;}
    need(e>=0,'ZIP end not found');
    const eAbs=source.size-n+e;
    need(u16(tail,e+4)===0&&u16(tail,e+6)===0&&u16(tail,e+8)===u16(tail,e+10),'Multi-disk ZIP unsupported');
    let count=u16(tail,e+10),size=u32(tail,e+12),offset=u32(tail,e+16),end=eAbs;
    if(count===65535||size===0xffffffff||offset===0xffffffff){
      const l=await readExact(source,eAbs-20,20);need(u32(l,0)===0x07064b50&&u32(l,4)===0&&u32(l,16)===1,'Invalid ZIP64 locator');
      const z=u64(l,8),r=await readExact(source,z,56);
      need(u32(r,0)===0x06064b50&&u64(r,4)===44&&z+56===eAbs-20&&u32(r,16)===0&&u32(r,20)===0&&u64(r,24)===u64(r,32),'Invalid ZIP64 end');
      const nc=u64(r,32),ns=u64(r,40),no=u64(r,48);
      need((count===65535||count===nc)&&(size===0xffffffff||size===ns)&&(offset===0xffffffff||offset===no),'ZIP64 end mismatch');
      count=nc;size=ns;offset=no;end=z;
    }
    need(count>0&&count<=30000&&size<=zipLimit&&offset<=end&&size===end-offset,'ZIP central directory exceeds limits or is malformed');
    const b=await readExact(source,offset,size),entries=new Map();
    let p=0;
    for(let i=0;i<count;i++){
      need(p+46<=b.length&&u32(b,p)===0x02014b50,'Invalid central ZIP entry');
      const flags=u16(b,p+8),method=u16(b,p+10),crc=u32(b,p+16);
      const n=u16(b,p+28),x=u16(b,p+30),c=u16(b,p+32);
      need(n>0&&n<=4096&&p+46+n+x+c<=b.length&&u16(b,p+34)===0,'Invalid ZIP entry fields');
      const name=decodeZipText(textDecoder,b.subarray(p+46,p+46+n));
      const [uncompressed,compressed,local]=zip64Extra(b.subarray(p+46+n,p+46+n+x),[u32(b,p+24),u32(b,p+20),u32(b,p+42)]);
      need(local<offset&&compressed<=offset-local,'ZIP entry outside data area');
      const key=name.toLowerCase();need(!entries.has(key),'Duplicate ZIP entry');
      entries.set(key,{name,flags,method,crc,uncompressed,compressed,local,central:offset});p+=46+n+x+c;
    }
    need(p===b.length,'Trailing ZIP central data');return entries;
  }
  async function entrySource(source,entry){
    need(entry&&!(entry.flags&~0x80e)&&[0,8].includes(entry.method),'Unsupported ZIP entry flags or method');
    const h=await readExact(source,entry.local,30);
    need(u32(h,0)===0x04034b50&&u16(h,6)===entry.flags&&u16(h,8)===entry.method,'ZIP local header mismatch');
    const n=u16(h,26),x=u16(h,28);need(n>0&&n<=4096&&x<=65535,'Invalid local name or extra');
    const name=decodeZipText(textDecoder,await readExact(source,entry.local+30,n));
    need(name===entry.name,'ZIP local filename mismatch');
    const data=entry.local+30+n+x;
    need(data<=entry.central&&entry.compressed<=entry.central-data,'ZIP entry crosses central directory');
    return subSource(source,data,entry.compressed);
  }
  async function manifestEntry(source,entry){
    need(entry&&entry.uncompressed>0&&entry.uncompressed<=manifestLimit&&entry.compressed>0&&entry.compressed<=manifestLimit,'Missing or oversized manifest');
    const region=await entrySource(source,entry),b=await readExact(region,0,region.size);
    let out=b;
    if(entry.method===8){
      const reader=new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const chunks=[];let total=0;
      try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;need(total<=entry.uncompressed&&total<=manifestLimit,'Manifest inflate limit exceeded');chunks.push(value);}}
      catch(e){await reader.cancel().catch(()=>{});throw e;}
      finally{reader.releaseLock();}
      out=new Uint8Array(total);let off=0;for(const chunk of chunks){out.set(chunk,off);off+=chunk.length;}
    }
    need(out.length===entry.uncompressed&&crc32(out)===entry.crc,'Manifest size or CRC mismatch');
    // XML in Windows packages may be UTF-8 or UTF-16 with a BOM.
    const encoding=out[0]===255&&out[1]===254?'utf-16le':out[0]===254&&out[1]===255?'utf-16be':'utf-8';
    return decodeZipText(new TextDecoder(encoding,{fatal:true}),out);
  }
  function version(v){
    need(typeof v==='string'&&/^\d{1,5}(?:\.\d{1,5}){3}$/.test(v),'Invalid package version');
    const a=v.split('.').map(Number);need(a.every(n=>n<=65535),'Version component out of range');return a;
  }
  function compareVersion(a,b){a=version(a);b=version(b);for(let i=0;i<4;i++)if(a[i]!==b[i])return a[i]-b[i];return 0;}
  const childList=(n,k)=>Array.from(n?.children||[]).filter(x=>x.localName===k);
  function onlyChild(n,k){const a=childList(n,k);need(a.length===1,'Missing or duplicate '+k);return a[0];}
  function packageIdentity(n){
    const name=n.getAttribute('Name')||'',publisher=n.getAttribute('Publisher')||'',v=n.getAttribute('Version')||'';
    need(/^[A-Za-z0-9.-]{3,50}$/.test(name)&&publisher.length>0&&publisher.length<=8192,'Invalid package identity');
    version(v);return {name,publisher,version:v};
  }
  function parseAppManifest(raw){
    const root=parseXML(raw).documentElement;
    need(root.localName==='Package'&&/^http:\/\/schemas\.microsoft\.com\/appx\/(?:manifest\/foundation\/windows10|2010\/manifest|2013\/manifest)$/.test(root.namespaceURI||''),'Unsupported app manifest namespace');
    const node=onlyChild(root,'Identity'),id=packageIdentity(node);
    const architecture=node.getAttribute('ProcessorArchitecture')||'neutral';
    need(['x86','x64','arm','arm64','neutral'].includes(architecture),'Unsupported architecture');
    const properties=onlyChild(root,'Properties'),deps=onlyChild(root,'Dependencies');
    const frameworks=childList(properties,'Framework'),resources=childList(properties,'ResourcePackage');
    const requirements=[],families=[],unsupported=[],hostRequirements=[],otherRequirements=[];
    for(const d of Array.from(deps.children)){
      if(d.localName==='TargetDeviceFamily'&&d.namespaceURI===root.namespaceURI){
        const name=d.getAttribute('Name')||'',min=d.getAttribute('MinVersion')||'';version(min);families.push({name,min});
      }else if(d.localName==='PackageDependency'&&d.namespaceURI===root.namespaceURI){
        const name=d.getAttribute('Name')||'',publisher=d.getAttribute('Publisher')||id.publisher,min=d.getAttribute('MinVersion')||'0.0.0.0';
        need(/^[A-Za-z0-9.-]{3,50}$/.test(name)&&publisher.length<=8192,'Invalid dependency identity');version(min);
        const optional=d.getAttributeNS('http://schemas.microsoft.com/appx/manifest/uap/windows10/6','Optional')==='true';
        requirements.push({name,publisher,min,optional});
      }else if(d.localName==='HostRuntimeDependency'&&['http://schemas.microsoft.com/appx/manifest/uap/windows10/10','http://schemas.microsoft.com/appx/manifest/uap/windows10/13'].includes(d.namespaceURI)){
        const name=d.getAttribute('Name')||'',publisher=d.getAttribute('Publisher')||'',min=d.getAttribute('MinVersion')||'';
        need(/^[A-Za-z0-9.-]{3,50}(?:_[a-hj-km-np-tv-z0-9]{13})?$/i.test(name)&&publisher.length>0&&publisher.length<=8192,'Invalid host runtime identity');version(min);
        hostRequirements.push({name,publisher,min,kind:'host-runtime',schema:d.namespaceURI.endsWith('/13')?'uap13':'uap10'});
        unsupported.push('HostRuntimeDependency');
      }else{
        // Unknown namespaces cannot masquerade as ordinary or optional
        // framework dependencies. Keep the unsupported type visible.
        unsupported.push(d.localName);
        otherRequirements.push({type:d.localName,namespace:d.namespaceURI||''});
      }
    }
    return {...id,resources:resourceQualifiers(root),displayName:childList(properties,'DisplayName')[0]?.textContent?.trim()||id.name,architecture,framework:frameworks.some(x=>x.textContent.trim()==='true'),resource:resources.some(x=>x.textContent.trim()==='true'),requirements,families,unsupported,hostRequirements,otherRequirements};
  }
  // Inventory only: these qualifiers do not authorize additional deployment.
  function resourceQualifiers(node){
    const containers=Array.from(node.children).filter(x=>x.localName==='Resources'&&x.namespaceURI===node.namespaceURI);
    need(containers.length<=1,'Ambiguous resource declarations');
    const rows=containers.length?Array.from(containers[0].children).filter(x=>x.localName==='Resource'&&x.namespaceURI===node.namespaceURI):[];
    need(rows.length<=1024,'Too many resource declarations');
    const languages=new Set(),scales=new Set(),dx=new Set();
    for(const row of rows){
      const lang=row.getAttribute('Language'),scale=row.getAttribute('Scale'),level=row.getAttribute('DXFeatureLevel');
      if(lang&&/^[a-z0-9-]{1,85}$/i.test(lang))languages.add(lang.toLowerCase());
      if(scale&&/^[0-9]{1,4}$/.test(scale)&&Number(scale)>0)scales.add(Number(scale));
      if(level&&/^[a-z0-9_.-]{1,32}$/i.test(level))dx.add(level);
    }
    return {languages:[...languages].sort(),scales:[...scales].sort((a,b)=>a-b),dx:[...dx].sort()};
  }
  function bundleResourceInventory(root){
    const nodes=childList(onlyChild(root,'Packages'),'Package').filter(p=>p.namespaceURI===root.namespaceURI&&(p.getAttribute('Type')||'resource')==='resource');
    need(nodes.length<=1024,'Too many bundle resource members');
    const names=new Set();
    return nodes.map(p=>{
      const file=p.getAttribute('FileName')||'';
      need(/^[A-Za-z0-9_.-]{1,256}\.(?:appx|msix)$/i.test(file)&&!names.has(file.toLowerCase()),'Invalid or duplicate bundle resource member');
      names.add(file.toLowerCase());
      return {file,resourceId:p.getAttribute('ResourceId')||'',...resourceQualifiers(p)};
    });
  }
  function resourceInventory(main,files){
    const m=main.manifest,original=main.file.identifier;
    const [name,v,, ,pub]=original.split('_');
    const embedded=(m.bundleResources||[]).filter(x=>x.present);
    const missing=(m.bundleResources||[]).filter(x=>!x.present);
    // Same family + exact version is a candidate, not proof of association.
    const separate=files.filter(f=>{
      if(f.kind!=='msix'||!validFullName(f.identifier))return false;
      const [n,ver,a,res,p]=f.identifier.split('_');
      if(n.toLowerCase()!==name.toLowerCase()||p.toLowerCase()!==pub.toLowerCase()||a!=='neutral'||!res||res==='~')return false;
      try{return compareVersion(ver,v)===0;}catch{return false;}
    }).map(f=>({identity:f.identifier,available:!!payloadUrl(f,false)&&/^[a-f0-9]{64}$/.test(f.sha256||'')}));
    return {embedded,missing,separate,application:m.resources||{languages:[],scales:[],dx:[]}};
  }
  function parseBundleManifest(raw,arch){
    const root=parseXML(raw).documentElement;
    need(root.localName==='Bundle'&&/^http:\/\/schemas\.microsoft\.com\/appx\/\d{4}\/bundle$/.test(root.namespaceURI||''),'Unsupported bundle namespace');
    const id=packageIdentity(onlyChild(root,'Identity'));
    const all=childList(onlyChild(root,'Packages'),'Package').filter(p=>p.getAttribute('Type')==='application');
    const exact=all.filter(p=>p.getAttribute('Architecture')===arch),neutral=all.filter(p=>(p.getAttribute('Architecture')||'neutral')==='neutral');
    const chosen=exact.length?exact:neutral;
    need(chosen.length===1,'Bundle application selection is ambiguous or missing');
    const p=chosen[0],file=p.getAttribute('FileName')||'';
    need(/^[A-Za-z0-9_.-]+\.(?:appx|msix)$/i.test(file)&&p.getAttribute('IsStub')!=='true','Unsupported bundle member or stub');
    return {...id,file,bundleResources:bundleResourceInventory(root),innerArchitecture:p.getAttribute('Architecture')||'neutral',innerVersion:p.getAttribute('Version')||null};
  }
  async function innerPackageSource(source,entry){
    if(entry.method===0){
      need(entry.uncompressed===entry.compressed,'Stored inner package size mismatch');
      return entrySource(source,entry);
    }
    // A deflated inner package cannot be randomly accessed without inflating
    // it. Bound both remote bytes and decoded memory; all compressed reads
    // pass through the original recorded source and its global budget.
    need(entry.method===8&&entry.compressed>0&&entry.compressed<=16*1024*1024&&entry.uncompressed>0&&entry.uncompressed<=32*1024*1024,'Compressed inner package exceeds bounded inspection limits');
    const region=await entrySource(source,entry);
    let offset=0,readError;
    const compressed=new ReadableStream({
      async pull(controller){
        if(offset===region.size){controller.close();return;}
        try{
          const b=await readExact(region,offset,Math.min(zipLimit,region.size-offset));
          offset+=b.length;controller.enqueue(b);
        }catch(e){readError=e;controller.error(e);}
      }
    },{highWaterMark:1});
    const reader=compressed.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const bytes=new Uint8Array(entry.uncompressed);let pos=0,crc=0xffffffff,done=false;
    try{
      for(;;){
        const result=await reader.read();if(result.done)break;
        const b=result.value;need(b.length<=bytes.length-pos,'Inner package inflate limit exceeded');
        bytes.set(b,pos);pos+=b.length;crc=crcUpdate(crc,b);
      }
      need(offset===region.size&&pos===bytes.length&&((crc^0xffffffff)>>>0)===entry.crc,'Inner package size or CRC mismatch');
      done=true;
      return {size:bytes.length,async read(o,n){validSpan(bytes.length,o,n);return bytes.slice(o,o+n);}};
    }catch(e){throw readError||e;}
    finally{if(!done)await reader.cancel().catch(()=>{});reader.releaseLock();}
  }
  async function inspectPackage(source,kind,arch){
    const directory=await zipDirectory(source);
    if(!kind.endsWith('bundle'))return parseAppManifest(await manifestEntry(source,directory.get('appxmanifest.xml')));
    const bundle=parseBundleManifest(await manifestEntry(source,directory.get('appxmetadata/appxbundlemanifest.xml')),arch);
    const entry=directory.get(bundle.file.toLowerCase());
    need(entry,'Missing inner package');
    const inner=await innerPackageSource(source,entry),inside=await zipDirectory(inner);
    const app=parseAppManifest(await manifestEntry(inner,inside.get('appxmanifest.xml')));
    need(app.name===bundle.name&&app.publisher===bundle.publisher&&app.architecture===bundle.innerArchitecture&&(!bundle.innerVersion||compareVersion(app.version,bundle.innerVersion)===0),'Bundle/inner package identity mismatch');
    return {...app,bundle:true,bundleVersion:bundle.version,bundleResources:bundle.bundleResources.map(r=>({...r,present:directory.has(r.file.toLowerCase())}))};
  }
  function unsupportedDependencyMessage(m){
    if(m.hostRequirements?.length)return 'HostRuntimeDependency requires a separate host application deployment plan: '+m.hostRequirements.map(x=>x.name+' >= '+x.min).join(', ');
    if(m.unsupported?.length)return 'Unsupported dependency types: '+[...new Set(m.unsupported)].join(', ');
    return '';
  }
  function targetCompatible(m,arch,os){
    return !m.resource&&!m.unsupported.length&&(m.architecture===arch||m.architecture==='neutral')&&m.families.some(f=>['Windows.Desktop','Windows.Universal'].includes(f.name)&&compareVersion(os,f.min)>=0);
  }
  const familyKey=m=>m.name.toLowerCase()+'\0'+m.publisher;
  function solveDependencies(main,candidates,arch,os){
    need(['x64','x86','arm64'].includes(arch),'Invalid target architecture');version(os);
    need(!main.manifest.framework&&targetCompatible(main.manifest,arch,os),unsupportedDependencyMessage(main.manifest)||'Main application not compatible with target');
    let steps=0;
    const eligible=candidates.filter(c=>c.manifest.framework&&targetCompatible(c.manifest,arch,os));
    function search(pending,selected,edges){
      need(++steps<=4096,'Dependency search limit exceeded');
      if(!pending.length)return selected;
      const [next,...rest]=pending,dep=next.dep,key=familyKey(dep);
      if(dep.optional)return search(rest,selected,edges);
      const options=selected.has(key)?[selected.get(key)]:eligible.filter(c=>familyKey(c.manifest)===key).sort((a,b)=>compareVersion(b.manifest.version,a.manifest.version)||Number(b.manifest.architecture===arch)-Number(a.manifest.architecture===arch));
      for(const option of options){
        if(compareVersion(option.manifest.version,dep.min)<0)continue;
        if(next.ancestors.includes(key))continue;
        if(selected.has(key)){const r=search(rest,selected,edges);if(r)return r;continue;}
        const s=new Map(selected);s.set(key,option);
        const more=option.manifest.requirements.map(d=>({dep:d,ancestors:[...next.ancestors,key]}));
        const r=search([...more,...rest],s,edges);if(r)return r;
      }
      return null;
    }
    const chosen=search(main.manifest.requirements.map(dep=>({dep,ancestors:[familyKey(main.manifest)]})),new Map(),[]);
    need(chosen,'Missing, conflicting, or cyclic required framework dependencies');
    return {main,dependencies:[...chosen.values()],status:'manifest-plan-unverified'};
  }
  function recordedSource(source,records){
    return {size:source.size,async read(offset,length){
      const b=await source.read(offset,length);
      records.push({offset,length,sha256:new Sha256().update(b).finish()});
      return b;
    }};
  }
  // Compare all metadata ranges used by the solver with the fully downloaded
  // bytes. This also detects changed remote content between inspect and export.
  class RangeReplay{
    constructor(records,size){
      need(Array.isArray(records)&&records.length<=400,'Invalid metadata replay list');
      this.records=records.map(r=>{
        validSpan(size,r.offset,r.length);
        need(r.length>0&&r.length<=zipLimit&&/^[a-f0-9]{64}$/.test(r.sha256),'Invalid metadata range proof');
        return {...r,seen:0,hash:new Sha256()};
      });
      this.pos=0;this.size=size;
    }
    add(b){
      need(b.length<=this.size-this.pos,'Replay exceeds file size');
      const end=this.pos+b.length;
      for(const r of this.records){
        const a=Math.max(this.pos,r.offset),z=Math.min(end,r.offset+r.length);
        if(a<z){r.hash.update(b.subarray(a-this.pos,z-this.pos));r.seen+=z-a;}
      }
      this.pos=end;
    }
    finish(){
      need(this.pos===this.size,'Metadata replay size mismatch');
      for(const r of this.records)need(r.seen===r.length&&r.hash.finish()===r.sha256,'Downloaded bytes differ from inspected manifest ranges');
    }
  }
  // Use authenticated FE3 identity hints only for ranking. Manifest and complete
  // package validation remain mandatory; never infer a missing identity.
  function rankMainCandidates(files,expectedName,arch){
    need(/^[A-Za-z0-9.-]{3,50}(?:_[a-hj-km-np-tv-z0-9]{13})?$/i.test(expectedName)&&['x64','x86','arm64'].includes(arch),'Invalid main selection target');
    const result=[];
    for(const [index,file] of files.entries()){
      if(file.kind!=='msix'||!file.url||!file.sha256||!validFullName(file.identifier))continue;
      const [name,v,a,r]=file.identifier.split('_');
      if(!matchesFamily(file.identifier,expectedName))continue;
      const bundle=file.name.toLowerCase().endsWith('bundle');
      if(bundle?(a!=='neutral'||r!=='~'):(!!r||![arch,'neutral'].includes(a)))continue;
      try{version(v);}catch{continue;}
      result.push({index,version:v,bundle,architecture:a,updateDate:fe3Date(file.updateDate)});
    }
    // Separate dated and undated groups; their relative recency is unknown.
    // Within each group compare fixed keys, never pairwise date availability.
    // The undated group is displayed last, not asserted to be older.
    const cmp=(a,b)=>a<b?-1:a>b?1:0;
    const key=c=>JSON.stringify(['identifier','sha256','updateId','revision','digest','name','size'].map(k=>String(files[c.index][k]??'')));
    return result.sort((a,b)=>Number(!!b.updateDate)-Number(!!a.updateDate)||cmp(b.updateDate||'',a.updateDate||'')||compareVersion(b.version,a.version)||Number(b.bundle)-Number(a.bundle)||Number(b.architecture===arch)-Number(a.architecture===arch)||cmp(key(a),key(b))||a.index-b.index);
  }
  function rankingDatePolicy(ranked){
    const dated=ranked.filter(x=>x.updateDate).length;
    if(dated===0)return 'version-only';
    if(dated===ranked.length)return 'chronological';
    // Dates are partial. Dated packages are already ordered; only an undated
    // one could be newer. Accept the newest dated package when no undated
    // package has a higher version. Some apps moved from year-style versions
    // (2019.x) to ordinary ones (11.x), so a year-style leader proves nothing
    // about an undated package that uses the other style.
    const top=ranked[0],yearStyle=v=>{const major=version(v)[0];return major>=2000&&major<2100;};
    if(!top.updateDate||!ranked.every(x=>x.version))return 'manual-mixed';
    return ranked.every(x=>x.updateDate||compareVersion(top.version,x.version)>=0&&(!yearStyle(top.version)||yearStyle(x.version)))?'agreed':'manual-mixed';
  }
  const testedProducts=Object.freeze({
    '9WZDNCRFJ3PT':'Microsoft.ZuneMusic',
    '9WZDNCRFHVN5':'Microsoft.WindowsCalculator',
    '9PCFS5B6T72H':'Microsoft.Paint'
  });
  function knownProductFamily(id){return Object.hasOwn(testedProducts,id)?testedProducts[id]:null;}
  function mainChoices(files,family,arch){
    if(family)return rankMainCandidates(files,family,arch).map(x=>x.index);
    return files.map((f,index)=>({f,index})).filter(({f})=>f.kind==='msix'&&f.url).map(x=>x.index);
  }
  async function autoPlan(files,expected,arch,os,notify=()=>{},allowHttp=false,planner=planCandidates,cancelled=()=>false){
    const ranked=rankMainCandidates(files,expected,arch),failures=[],terminalFailures=new Map();
    need(ranked.length>0,'No compatible main package identified');
    const policy=rankingDatePolicy(ranked);
    need(policy!=='manual-mixed','Mixed FE3 update dates; choose a main package manually');
    // With partial dates only the agreed package is certain; the order of the
    // remaining ones is not, so never fall back to them automatically.
    for(const candidate of ranked.slice(0,policy==='agreed'?1:5)){
      need(!cancelled(),'Download cancelled');
      notify('Checking version '+candidate.version+(candidate.updateDate?' ('+candidate.updateDate.slice(0,7)+')':'')+'…');
      try{
        const plan=await planner(files,candidate.index,arch,os,notify,allowHttp,undefined,terminalFailures,cancelled);
        need(!cancelled(),'Download cancelled');
        need(matchesFamily(plan.main.file.identifier,expected)&&plan.main.manifest.name.toLowerCase()===expected.split('_')[0].toLowerCase(),'Main package identity mismatch');
        need(!plan.warnings.length,'Uninspected framework candidates');
        const items=packagePlan(plan);
        return {plan,items,candidate,failures};
      }catch(e){if(cancelled()||e?.message==='Download cancelled')throw Error('Download cancelled');failures.push({version:candidate.version,error:e.message});}
    }
    throw Error('No verified candidate plan: '+failures.map(x=>x.version+': '+x.error).join('; '));
  }
  // Prefer newer exact-publisher standalone frameworks. Only inspect a
  // candidate when the dependency graph needs it; backtrack on conflicts.
  function safeInspectReason(value){
    const msg=String(value||'');
    // Only known diagnostics, never raw request URLs, tokens or response bodies.
    if(/^Server did not honor HTTP Range \(status (?:401|403|404|410)\) \[https?:\/\/[a-z0-9.-]+; renewal (?:attempted|unavailable)\](?:; exact-revision renewal failed)?$/.test(msg))return msg;
    if(/^Range (?:timeout|aborted|network error|request failed)(?: \((?:https?:\/\/[a-z0-9.-]+)(?:; (?:status \d{1,3}|[A-Z0-9_]{1,64}|TLS error|permission denied|mixed content|redirect|network error|fetch failed))*\))?$/i.test(msg))return msg;
    if(/^(?:HTTP \d{3}|Metadata budget exhausted|Invalid ZIP text encoding|Invalid or oversized XML|Server did not honor HTTP Range(?: \(status \d{3}\))?|Content-Range mismatch|Unsupported framework bundle candidate|Download cancelled)$/.test(msg))return msg;
    return 'Manifest inspection or validation failed (details withheld)';
  }
  async function lazyDependencyPlan(main,pool,arch,os,inspect){
    need(!main.manifest.framework&&targetCompatible(main.manifest,arch,os),unsupportedDependencyMessage(main.manifest)||'Main application not compatible with target');
    const cache=new Map(),catalog=new Map(),failures=new Map(),rejections=new Set();
    const explain=(dep,reason)=>{if(rejections.size<24)rejections.add(dep.name+' >= '+dep.min+': '+reason);};
    let steps=0;
    function options(dep){
      const key=familyKey(dep);
      if(catalog.has(key))return catalog.get(key);
      const name=dep.name.toLowerCase(),publisher=publisherId(dep.publisher),out=[],bad=[];
      for(const file of pool){
        if(!file.identifier?.toLowerCase().startsWith(name+'_')&&file.packageIdentity?.toLowerCase()!==name)continue;
        if(validFullName(file.identifier)){
          const [n,v,a,r,p]=file.identifier.split('_');
          if(n.toLowerCase()!==name||p.toLowerCase()!==publisher)continue;
          const bundle=file.name.toLowerCase().endsWith('bundle');
          if(!bundle&&(![arch,'neutral'].includes(a)||r))continue;
          // Native deployment accepts standalone framework dependencies only.
          if(bundle){bad.push({file:file.identifier,error:'Unsupported framework bundle candidate'});continue;}
          try{version(v);}catch{bad.push({file:file.identifier,error:'Unparseable framework candidate version'});continue;}
          out.push({file,version:v,architecture:a});
        }else{
          // Unknown identity is not silently treated as an older candidate.
          if(!['unknown','neutral',arch,undefined].includes(file.architecture)&&!file.name.toLowerCase().endsWith('bundle'))continue;
          bad.push({file:file.identifier||file.name,error:'Unparseable framework candidate identity'});
        }
      }
      out.sort((a,b)=>compareVersion(b.version,a.version)||Number(b.architecture===arch)-Number(a.architecture===arch));
      const entry={out,bad};catalog.set(key,entry);return entry;
    }
    async function get(candidate,key){
      if(!cache.has(candidate.file)){
        try{cache.set(candidate.file,await inspect(candidate.file));}
        catch(e){
          if(e?.message==='Too many matching manifest candidates'||e?.message==='Metadata budget exhausted'||e?.message==='Download cancelled')throw e;
          cache.set(candidate.file,null);
          if(!failures.has(key))failures.set(key,[]);
          failures.get(key).push({file:candidate.file.identifier,error:safeInspectReason(e.message),version:candidate.version});
        }
      }
      return cache.get(candidate.file);
    }
    async function search(pending,chosen){
      need(++steps<=4096,'Dependency search limit exceeded');
      if(!pending.length)return chosen;
      const [{dep,ancestors},...rest]=pending,key=familyKey(dep);
      if(dep.optional)return search(rest,chosen);
      if(ancestors.includes(key)){explain(dep,'Cyclic dependency');return null;}
      if(chosen.has(key)){
        const current=chosen.get(key).manifest.version;
        if(compareVersion(current,dep.min)<0){explain(dep,'Selected version '+current+' is below minimum');return null;}
        return search(rest,chosen);
      }
      const opts=options(dep);
      if(!opts.out.length){
        if(opts.bad.length)for(const b of opts.bad.slice(0,4))explain(dep,b.error);
        else explain(dep,'No matching standalone FE3 candidate for publisher and architecture '+arch);
      }else if(compareVersion(opts.out[0].version,dep.min)<0)explain(dep,'Highest FE3 version '+opts.out[0].version+' is below minimum');
      for(const candidate of opts.out){
        if(compareVersion(candidate.version,dep.min)<0)break;
        const entry=await get(candidate,key);
        if(!entry){explain(dep,'Inspect '+candidate.version+' failed: '+safeInspectReason(failures.get(key)?.find(x=>x.file===candidate.file.identifier)?.error));continue;}
        const m=entry.manifest;
        if(!m.framework||m.resource){explain(dep,'Candidate '+candidate.version+' is not a standalone framework');continue;}
        if(familyKey(m)!==key){explain(dep,'Manifest publisher or family mismatch');continue;}
        if(!targetCompatible(m,arch,os)){
          const min=m.families.filter(f=>['Windows.Desktop','Windows.Universal'].includes(f.name)).map(f=>f.min).sort(compareVersion)[0];
          explain(dep,min&&compareVersion(os,min)<0?'Windows MinVersion '+min+' exceeds target '+os:'Manifest incompatible with target '+arch+' / '+os);continue;
        }
        if(compareVersion(m.version,dep.min)<0){explain(dep,'Manifest version '+m.version+' below minimum');continue;}
        const next=new Map(chosen);next.set(key,entry);
        const more=entry.manifest.requirements.map(d=>({dep:d,ancestors:[...ancestors,key]}));
        const result=await search([...more,...rest],next);
        if(result)return result;
      }
      return null;
    }
    const chosen=await search(main.manifest.requirements.map(dep=>({dep,ancestors:[familyKey(main.manifest)]})),new Map());
    need(chosen,'Missing, conflicting, or cyclic required framework dependencies'+(rejections.size?': '+[...rejections].join('; '):''));
    const warnings=[],diagnostics=[];
    for(const [key,entry] of chosen){
      warnings.push(...(catalog.get(key)?.bad||[]));
      for(const failure of failures.get(key)||[]){
        (compareVersion(failure.version,entry.manifest.version)>=0?warnings:diagnostics).push(failure);
      }
    }
    // A rejected newer branch may have required a different family. If
    // that family's metadata could not be read, its rejection is uncertain,
    // not proof of incompatibility. Preserve warnings for attempted families
    // absent from the final closure; never inspect unrelated catalog families.
    for(const [key,entry] of catalog){
      if(chosen.has(key))continue;
      for(const failure of entry.bad)warnings.push({...failure,error:'Unresolved alternate dependency branch: '+failure.error});
      for(const failure of failures.get(key)||[])warnings.push({...failure,error:'Unresolved alternate dependency branch: '+failure.error});
    }
    return {main,dependencies:[...chosen.values()],status:'manifest-plan-unverified',warnings,diagnostics,inspected:cache.size+1};
  }
  function eligibleHttpFallback(error){
    const msg=String(error?.message||'');
    if(transientRangeError(error))return true;
    // HTTP is an explicitly authorized original transport, not a TLS bypass
    // for the authenticated metadata endpoints. Never downgrade on bad bytes,
    // redirect, permission denial, or HTTP response validation failures.
    return /^Range network error \(https:\/\/[^;)]+(?:; status 0)?; (?:ERR_TLS_CERT_ALTNAME_INVALID|ERR_CERT_COMMON_NAME_INVALID|ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR|ERR_CONNECTION_REFUSED|ERR_SSL_PROTOCOL_ERROR|ERR_SSL_VERSION_OR_CIPHER_MISMATCH|TLS error)\)$/.test(msg);
  }
  async function choosePayloadTransport(file,budget,consent,makeSource=rangeSource,hostCache=new Map(),cancelled=()=>false) {
    need(!cancelled(),'Download cancelled');
    if(!consent||!originalHttpCdn(file.httpUrl)||!safeCdn(file.url)||!/^[a-f0-9]{64}$/.test(file.sha256||''))return false;
    // Extension fetch cannot reliably expose certificate/permission error codes.
    // An explicit original-HTTP mode is not an automatic downgrade.
    if(typeof globalThis.StorePackOriginalHttpMode==='function'&&globalThis.StorePackOriginalHttpMode())return true;
    const host=new URL(file.url).hostname,originalHost=new URL(file.httpUrl).hostname;
    // Cache only refused TCP or timeout during this plan; never cache TLS, policy or HTTP validation errors.
    if(host===originalHost&&(hostCache.get(host)||0)>Date.now())return true;
    try{
      const b=await makeSource(file,budget,false,cancelled).read(0,4);
      need(!cancelled(),'Download cancelled');
      need(b.length===4&&b[0]===80&&b[1]===75&&b[2]===3&&b[3]===4,'HTTPS probe is not a ZIP local header');
      return false;
    }catch(e){
      need(!cancelled(),'Download cancelled');
      if(!eligibleHttpFallback(e))throw e;
      if(host===originalHost&&(/^Range timeout(?:$| \(https:\/\/[a-z0-9.-]+\)$)/.test(e.message)||/^Range network error \(https:\/\/[^;)]+(?:; status 0)?; ERR_CONNECTION_REFUSED\)$/.test(e.message)))hostCache.set(host,Date.now()+30000);
      return true;
    }
  }
  // Inspection is transactional: discard all recorded ranges on renewal.
  // Only the existing authenticated exact-revision renewal path is allowed.
  async function inspectManifestWithRecovery(file,budget,consent,arch,hostCache=new Map(),options={}){
    const makeSource=options.makeSource||rangeSource,inspect=options.inspect||inspectPackage,cancelled=options.cancelled||(()=>false);
    const kind=file.name.split('.').pop().toLowerCase();
    let current=file,mode,renewed=false;
    const describeFailure=error=>{
      if(!renewalError(error))return error;
      const url=payloadUrl(current,mode===true);
      if(!url)return error;
      const u=new URL(url);
      return Error(error.message+' ['+u.protocol+'//'+u.hostname+'; renewal '+(renewed?'attempted':'unavailable')+']');
    };
    for(;;){
      need(!cancelled(),'Download cancelled');
      const ranges=[];
      try{
        if(mode===undefined)mode=await choosePayloadTransport(current,budget,consent,makeSource,hostCache,cancelled);
        const source=makeSource(current,budget,mode,cancelled);
        const retrySource={size:source.size,read:(offset,length)=>readWithRetry(()=>source.read(offset,length),cancelled,options.wait)};
        const manifest=await inspect(recordedSource(retrySource,ranges),kind,arch);
        need(!cancelled(),'Download cancelled');
        return {file:current,manifest,ranges,allowHttp:mode};
      }catch(e){
        need(!cancelled(),'Download cancelled');
        if(renewed||!renewalError(e))throw describeFailure(e);
        const item={...current,identity:current.identifier,file:current.name,allowHttp:mode===true};
        if(!renewable(item))throw describeFailure(e);
        renewed=true;
        let next;
        try{next=await renewPayload(item,options.locationsFor||revisionLocations,cancelled);}
        catch{need(!cancelled(),'Download cancelled');throw Error(describeFailure(e).message+'; exact-revision renewal failed');}
        need(!cancelled(),'Download cancelled');
        // Preserve the chosen scheme. A renewed URL is not authorization
        // to downgrade HTTPS, and missing original HTTP must fail closed.
        if(mode===true)need(originalHttpCdn(next.httpUrl)&&next.allowHttp===true,'Renewed original HTTP URL unavailable');
        current={...current,url:next.url,httpUrl:next.httpUrl};
      }
    }
  }
  async function planCandidates(files,mainIndex,arch,os,notify=()=>{},allowHttp=false,inspectOverride,terminalFailures=new Map(),cancelled=()=>false){
    need(Number.isInteger(mainIndex)&&files[mainIndex]?.kind==='msix','Select a main candidate');
    version(os);need(['x64','x86','arm64'].includes(arch),'Invalid architecture');
    const selected=files[mainIndex],pool=files.filter((f,i)=>i!==mainIndex&&f.kind==='msix'&&f.url);
    const budget={requests:400,bytes:48*1024*1024},hostCache=new Map();let count=0;
    async function inspect(file){
      need(!cancelled(),'Download cancelled');
      need(count<40,'Too many matching manifest candidates');count++;
      notify('Inspecting '+count+' manifests…');
      // A terminal 403 after exact-revision recovery remains a blocking
      // failure for this exact FE3 object throughout one automatic selection.
      // No host-wide negative cache, no persistence, no skipping other candidates.
      if(terminalFailures.has(file))throw terminalFailures.get(file);
      let entry;
      try{
        entry=inspectOverride?{file,manifest:await inspectOverride(file),ranges:[],allowHttp}:await inspectManifestWithRecovery(file,budget,allowHttp,arch,hostCache,{cancelled});
      }catch(e){
        if(/^Server did not honor HTTP Range \(status 403\) \[https?:\/\/[a-z0-9.-]+; renewal attempted\](?:; exact-revision renewal failed)?$/.test(String(e?.message||'')))terminalFailures.set(file,e);
        throw e;
      }
      need(!cancelled(),'Download cancelled');
      const {manifest}=entry;
      const unsupported=unsupportedDependencyMessage(manifest);
      need(!unsupported,unsupported);
      // Authenticate the identity binding and eligibility before using any
      // candidate in the dependency graph, not only after choosing a plan.
      packagePlan({status:'manifest-plan-unverified',main:entry,dependencies:[]});
      return entry;
    }
    let main;
    try{main=await inspect(selected);}catch(e){if(cancelled()||e?.message==='Download cancelled')throw Error('Download cancelled');throw Error('Main manifest: '+e.message);}
    const result=await lazyDependencyPlan(main,pool,arch,os,inspect);
    need(!cancelled(),'Download cancelled');
    return {...result,resourceInventory:resourceInventory(main,files),targetArch:arch,bytesRead:48*1024*1024-budget.bytes,requests:400-budget.requests,
      offlineStatus:'unverified',note:'Required manifest frameworks only. Optional/resource/language/external content and licensing not proven. Candidate set may be incomplete.'};
  }


  // Build pipeline replaces this constant with the compiled, audited native stub.
  const EMBEDDED_STUB = null; // @build-stub
  const shaK=Uint32Array.from([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  const rotr=(x,n)=>(x>>>n)|(x<<(32-n));
  class Sha256{
    constructor(){this.h=Uint32Array.from([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);this.buf=new Uint8Array(64);this.used=0;this.bytes=0n;this.w=new Uint32Array(64);this.finished=false;}
    block(b,off){
      const w=this.w,d=new DataView(b.buffer,b.byteOffset+off,64);
      for(let i=0;i<16;i++)w[i]=d.getUint32(i*4);
      for(let i=16;i<64;i++){const a=w[i-15],z=w[i-2];w[i]=(w[i-16]+(rotr(a,7)^rotr(a,18)^(a>>>3))+w[i-7]+(rotr(z,17)^rotr(z,19)^(z>>>10)))>>>0;}
      let [a,c,e,g,j,k,l,m]=this.h;
      for(let i=0;i<64;i++){
        const t1=(m+(rotr(j,6)^rotr(j,11)^rotr(j,25))+((j&k)^(~j&l))+shaK[i]+w[i])>>>0;
        const t2=((rotr(a,2)^rotr(a,13)^rotr(a,22))+((a&c)^(a&e)^(c&e)))>>>0;
        m=l;l=k;k=j;j=(g+t1)>>>0;g=e;e=c;c=a;a=(t1+t2)>>>0;
      }
      const v=[a,c,e,g,j,k,l,m];for(let i=0;i<8;i++)this.h[i]=(this.h[i]+v[i])>>>0;
    }
    update(b){
      need(!this.finished&&b instanceof Uint8Array,'Invalid hash update');this.bytes+=BigInt(b.length);
      let p=0;
      if(this.used){const n=Math.min(64-this.used,b.length);this.buf.set(b.subarray(0,n),this.used);this.used+=n;p+=n;if(this.used===64){this.block(this.buf,0);this.used=0;}}
      while(p+64<=b.length){this.block(b,p);p+=64;}
      if(p<b.length){this.buf.set(b.subarray(p),0);this.used=b.length-p;}return this;
    }
    finish(){
      need(!this.finished,'Hash already finished');const bits=this.bytes*8n;need(bits<2n**64n,'Hash length overflow');
      const pad=new Uint8Array(this.used<56?64-this.used:128-this.used);pad[0]=128;new DataView(pad.buffer).setBigUint64(pad.length-8,bits);this.update(pad);this.finished=true;
      return Array.from(this.h,x=>x.toString(16).padStart(8,'0')).join('');
    }
  }
  const enc=new TextEncoder();
  function record(n,fill){const b=new Uint8Array(n);fill(new DataView(b.buffer),b);return b;}
  function crcUpdate(c,b){for(const x of b)c=(c>>>8)^zipCrcTable[(c^x)&255];return c>>>0;}
  function validArchiveName(n){return n==='manifest.json'||/^(?:main|dep-\d{3})\.(?:appx|msix|appxbundle|msixbundle)$/.test(n);}
  function validFullName(n){return typeof n==='string'&&/^[A-Za-z0-9.-]{3,50}_\d{1,5}(?:\.\d{1,5}){3}_(?:x64|x86|arm64|arm|neutral)_(?:[A-Za-z0-9.-]*|~)_[a-z0-9]{13}$/i.test(n);}
  class ZipWriter{
    constructor(sink,prefixLength=0){need(Number.isSafeInteger(prefixLength)&&prefixLength>=0,'Invalid prefix size');this.sink=sink;this.base=BigInt(prefixLength);this.pos=0n;this.entries=[];this.names=new Set();this.done=false;this.failed=false;}
    async write(b){await this.sink.write(b);this.pos+=BigInt(b.length);}
    async add(name,size,source,expected){
      need(!this.done&&!this.failed&&this.entries.length<129&&validArchiveName(name)&&!this.names.has(name),'Invalid or duplicate archive entry');
      need(Number.isSafeInteger(size)&&size>0&&/^[a-f0-9]{64}$/.test(expected),'Invalid entry size or SHA-256');
      this.failed=true;const n=enc.encode(name),local=this.pos,z=BigInt(size);
      const header=record(30+n.length+20,(d,b)=>{
        d.setUint32(0,0x04034b50,true);d.setUint16(4,45,true);d.setUint16(6,0x808,true);
        d.setUint32(18,0xffffffff,true);d.setUint32(22,0xffffffff,true);d.setUint16(26,n.length,true);d.setUint16(28,20,true);b.set(n,30);
        let p=30+n.length;d.setUint16(p,1,true);d.setUint16(p+2,16,true);d.setBigUint64(p+4,z,true);d.setBigUint64(p+12,z,true);
      });
      await this.write(header);
      let received=0,crc=0xffffffff;const sha=new Sha256();
      for await(const b of source){
        need(b instanceof Uint8Array&&b.length>0&&b.length<=zipLimit&&b.length<=size-received,'Invalid download chunk size');
        received+=b.length;sha.update(b);crc=crcUpdate(crc,b);await this.write(b);
      }
      need(received===size,'Download size mismatch');need(sha.finish()===expected,'Download SHA-256 mismatch');
      crc=(crc^0xffffffff)>>>0;
      await this.write(record(24,d=>{d.setUint32(0,0x08074b50,true);d.setUint32(4,crc,true);d.setBigUint64(8,z,true);d.setBigUint64(16,z,true);}));
      this.entries.push({n,local,z,crc});this.names.add(name);this.failed=false;
    }
    async finish(){
      need(!this.done&&!this.failed&&this.names.has('manifest.json')&&[...this.names].filter(n=>n.startsWith('main.')).length===1,'Invalid archive contents');
      this.done=true;const cd=this.pos;
      for(const {n,local,z,crc} of this.entries){
        await this.write(record(46+n.length+28,(d,b)=>{
          d.setUint32(0,0x02014b50,true);d.setUint16(4,45,true);d.setUint16(6,45,true);d.setUint16(8,0x808,true);d.setUint32(16,crc,true);
          d.setUint32(20,0xffffffff,true);d.setUint32(24,0xffffffff,true);d.setUint16(28,n.length,true);d.setUint16(30,28,true);d.setUint32(42,0xffffffff,true);b.set(n,46);
          const p=46+n.length;d.setUint16(p,1,true);d.setUint16(p+2,24,true);d.setBigUint64(p+4,z,true);d.setBigUint64(p+12,z,true);d.setBigUint64(p+20,local,true);
        }));
      }
      const cdSize=this.pos-cd,e64=this.pos,count=BigInt(this.entries.length);
      await this.write(record(56,d=>{d.setUint32(0,0x06064b50,true);d.setBigUint64(4,44n,true);d.setUint16(12,45,true);d.setUint16(14,45,true);d.setBigUint64(24,count,true);d.setBigUint64(32,count,true);d.setBigUint64(40,cdSize,true);d.setBigUint64(48,cd,true);}));
      await this.write(record(20,d=>{d.setUint32(0,0x07064b50,true);d.setBigUint64(8,e64,true);d.setUint32(16,1,true);}));
      const length=this.pos+46n;
      await this.write(record(46,(d,b)=>{d.setUint32(0,0x06054b50,true);d.setUint16(8,0xffff,true);d.setUint16(10,0xffff,true);d.setUint32(12,0xffffffff,true);d.setUint32(16,0xffffffff,true);d.setUint16(20,24,true);b.set(enc.encode('MSOZIP01'),22);d.setBigUint64(30,this.base,true);d.setBigUint64(38,length,true);}));
      return this.pos;
    }
  }
  function publisherId(publisher){
    // Windows publisher ID: first 64 SHA-256 bits of UTF-16LE, encoded with Windows base32.
    const b=new Uint8Array(publisher.length*2),d=new DataView(b.buffer);
    for(let i=0;i<publisher.length;i++)d.setUint16(i*2,publisher.charCodeAt(i),true);
    const hex=new Sha256().update(b).finish().slice(0,16);
    let value=BigInt('0x'+hex)<<1n,out='';const alphabet='0123456789abcdefghjkmnpqrstvwxyz';
    for(let i=12;i>=0;i--)out+=alphabet[Number((value>>BigInt(i*5))&31n)];
    return out;
  }
  function packagePlan(plan){
    need(plan?.status==='manifest-plan-unverified','Missing dependency plan');
    need(!plan.warnings?.length,'Uninspected candidates; review before packaging');
    const chosen=[plan.main,...plan.dependencies],identities=new Set();
    need(chosen.length<=128,'Too many packages');
    return chosen.map(({file,manifest,ranges=[],allowHttp=false},i)=>{
      const ext=file.name.split('.').pop().toLowerCase(),identity=file.identifier;
      need(['appx','msix','appxbundle','msixbundle'].includes(ext)&&file.kind==='msix'&&payloadUrl(file,allowHttp),'Unsupported package candidate');
      need(validFullName(identity),'Missing exact FE3 package full name');
      const [name,v,arch,resource,publisher]=identity.split('_'),bundle=ext.endsWith('bundle');
      need(name.toLowerCase()===manifest.name.toLowerCase()&&compareVersion(v,bundle?manifest.bundleVersion:manifest.version)===0&&publisher.toLowerCase()===publisherId(manifest.publisher),'FE3/manifest identity mismatch');
      need(bundle?arch==='neutral'&&resource==='~':arch===manifest.architecture&&!resource,'Unexpected bundle/resource identity');
      const digest=file.sha256;
      need(typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest),'No SHA-256 in FE3 metadata; cannot create verified archive');
      need(Number.isSafeInteger(file.size)&&file.size>0,'Missing package size');
      need(!identities.has(identity.toLowerCase()),'Duplicate package identity');identities.add(identity.toLowerCase());
      need(!allowHttp||!originalHttpCdn(file.httpUrl)||ranges.length>0,'HTTP export requires recorded manifest ranges');
      return {file:(i===0?'main':'dep-'+String(i).padStart(3,'0'))+'.'+ext,sha256:digest,identity,url:file.url,httpUrl:file.httpUrl,allowHttp,ranges,size:file.size,kind:'msix',updateId:file.updateId,revision:file.revision,digest:file.digest,origin:file.origin,...(i===0&&plan.targetArch?{targetArch:plan.targetArch,...(file.origin?{mainKind:'store-msix'}:{}),displayName:safeDisplayName(plan.displayName)||safeDisplayName(manifest.displayName)||manifest.name}: {})};
    });
  }
  function transientNetworkDetail(msg,prefix){
    if(!msg.startsWith(prefix+' network error (')||!msg.endsWith(')'))return false;
    const fields=msg.slice((prefix+' network error (').length,-1).split('; ');
    // Only sanitized diagnostics from rangeNetworkDetail. Never retry a
    // known certificate, policy, permission or redirect error as generic 0.
    if(fields.slice(1).some(x=>/^(?:permission denied|mixed content|redirect|TLS error|ERR_CERT_|ERR_SSL_|ERR_BLOCKED_|ERR_ACCESS_DENIED|UNABLE_TO_GET_ISSUER_CERT_LOCALLY)/.test(x)))return false;
    const status=fields.find(x=>/^status \d+$/.test(x));
    if(status&&!/^status (?:0|408|429|500|502|503|504)$/.test(status))return false;
    return fields.slice(1).every(x=>/^(?:status (?:0|408|429|500|502|503|504)|fetch failed|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_NETWORK_CHANGED|ERR_TIMED_OUT|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_ABORTED|ECONNRESET|ETIMEDOUT)$/.test(x));
  }
  function transientRangeError(error){
    const msg=String(error?.message||'');
    return /^Range timeout(?: |$|\()/.test(msg)
      ||transientNetworkDetail(msg,'Range')
      || /^Server did not honor HTTP Range \(status (?:408|429|500|502|503|504)\)$/.test(msg);
  }
  async function cancellableWait(ms,cancelled=()=>false,wait){
    need(!cancelled(),'Download cancelled');
    let timer,poll;
    try{
      await Promise.race([
        wait?Promise.resolve().then(()=>wait(ms)):new Promise(resolve=>{timer=setTimeout(resolve,ms);}),
        new Promise((_,reject)=>{poll=setInterval(()=>{if(cancelled())reject(Error('Download cancelled'));},50);})
      ]);
      need(!cancelled(),'Download cancelled');
    }finally{clearTimeout(timer);clearInterval(poll);}
  }
  async function readWithRetry(read,cancelled=()=>false,wait){
    for(let attempt=0;;attempt++){
      need(!cancelled(),'Download cancelled');
      try{
        const result=await read();
        need(!cancelled(),'Download cancelled');
        return result;
      }catch(e){
        if(cancelled())throw Error('Download cancelled');
        if(attempt>=3||!transientRangeError(e))throw e;
        await cancellableWait(500*2**attempt,cancelled,wait);
      }
    }
  }
  function urlExpired(url,now=Date.now(),margin=30000){
    if(!url)return true;
    const expiry=new URL(url).searchParams.get('P1');
    return !!(expiry&&/^\d+$/.test(expiry)&&Number(expiry)*1000<=now+margin);
  }
  function renewable(item){
    return !!(guid(item.updateId)&&/^\d{1,10}$/.test(String(item.revision))&&digestKey(item.digest)&&/^[a-f0-9]{64}$/.test(item.sha256||'')&&validFullName(item.identity)&&item.origin&&Array.isArray(item.origin.categories)&&item.origin.categories.length>0&&item.origin.categories.length<=4&&item.origin.categories.every(guid));
  }
  function renewedPayload(item,files,now=Date.now()){
    need(renewable(item),'Missing original authenticated revision metadata');
    const same=files.filter(f=>f.kind==='msix'&&f.updateId.toLowerCase()===item.updateId.toLowerCase()&&String(f.revision)===String(item.revision)&&f.digest===item.digest&&f.sha256===item.sha256&&f.size===item.size&&f.identifier.toLowerCase()===item.identity.toLowerCase()&&f.name.split('.').pop().toLowerCase()===item.file.split('.').pop().toLowerCase());
    need(same.length===1,'Renewal did not return the exact original package revision, identity, size and digests');
    const next={...item,url:same[0].url,httpUrl:same[0].httpUrl};
    const oldTransport=payloadUrl(item,item.allowHttp===true);
    // Preserve the transport mode chosen during manifest inspection. Never
    // switch from HTTPS to HTTP merely because a renewed link offers HTTP.
    if(oldTransport&&new URL(oldTransport).protocol==='https:')next.allowHttp=false;
    const url=payloadUrl(next,next.allowHttp===true);
    need(url&&!urlExpired(url,now),'Renewed package URL unavailable or expired');
    return next;
  }
  // Session memory only; never include cookie data in a package plan,
  // diagnostic JSON, output archive or persistent browser storage.
  let fe3SessionCookie=null;
  function usableCookie(cookie,now=Date.now()){
    return !!(cookie&&typeof cookie.data==='string'&&cookie.data.length>0&&cookie.data.length<=65536&&Date.parse(cookie.expires)>now+60000);
  }
  function cookieFault(error){
    // Only a parsed SOAP fault code identifying a cookie problem permits
    // one fresh-cookie retry. Generic TLS, XML or authorization errors do not.
    const m=String(error?.message||'').match(/^(?:HTTP \d+ \(SOAP |SOAP )([A-Za-z0-9_.:/-]+)\)?$/);
    return !!m&&m[1].split('/').some(x=>/^(?:[A-Za-z0-9_.-]+:)?(?:CookieExpired|ExpiredCookie|InvalidCookie|CookieInvalid)$/i.test(x));
  }
  async function withFreshCookieRetry(getCookie,send,clear){
    for(let attempt=0;attempt<2;attempt++){
      const cookie=await getCookie(attempt===1);
      try{return await send(cookie);}
      catch(e){
        clear(cookie);
        if(attempt||!cookieFault(e))throw e;
      }
    }
  }
  async function revisionLocations(item,cancelled=()=>false){
    need(!cancelled(),'Download cancelled');
    const {market,arch,os}=item.origin;
    targetProfile(market,arch,os);
    const soap=(url,body)=>requestText(url,'POST',body,'application/soap+xml; charset=utf-8',cancelled);
    const uuid=()=>crypto.randomUUID(),now=()=>new Date().toISOString();
    return withFreshCookieRetry(async force=>{
      if(force||!usableCookie(fe3SessionCookie)){
        const doc=parseXML(await soap(FE3,cookieEnvelope(uuid(),now())));
        fe3SessionCookie=readCookie(first(doc,'GetCookieResult'));
      }
      return fe3SessionCookie;
    },async cookie=>{
      const raw=await soap(FE3_SECURED,infoEnvelope(item,cookie,market,uuid(),now(),arch,os));
      const fault=soapFaultCode(raw);
      if(fault)throw Error('SOAP '+fault);
      return parseLocations(raw);
    },cookie=>{if(fe3SessionCookie===cookie)fe3SessionCookie=null;});
  }
  async function renewPayload(item,locationsFor=revisionLocations,cancelled=()=>false){
    need(!cancelled(),'Download cancelled');
    need(renewable(item),'Missing original authenticated revision metadata');
    // GetExtendedUpdateInfo2 returns URLs keyed by digest, not a new manifest.
    // Keep the original authenticated revision, size, identity and SHA-256;
    // the archive writer still verifies the entire payload against that hash.
    const locations=await locationsFor(item,cancelled);
    need(!cancelled(),'Download cancelled');
    const matched=matchLocations([{...item,identifier:item.identity,name:item.file}],locations);
    return renewedPayload(item,matched);
  }
  function renewalError(error){
    return /^Server did not honor HTTP Range \(status (?:401|403|404|410)\)$/.test(String(error?.message||''));
  }
  function streamHeaders(response,start,total,url){
    const status=response.status;
    need(status===206||(start===0&&status===200),'Server did not honor HTTP Range'+(Number.isInteger(status)&&status>=100&&status<=599?' (status '+status+')':''));
    const original=originalHttpCdn(url);
    need(original?originalHttpCdn(response.finalUrl)===original:!!safeCdn(response.finalUrl),'Unexpected stream response host or redirect');
    const h=new Map();
    for(const line of String(response.responseHeaders||'').split(/\r?\n/)){
      const p=line.indexOf(':');if(p<0)continue;
      const k=line.slice(0,p).trim().toLowerCase();
      if(['content-range','content-length','content-encoding'].includes(k)){need(!h.has(k),'Duplicate stream header');h.set(k,line.slice(p+1).trim());}
    }
    need(!h.has('content-encoding')||h.get('content-encoding').toLowerCase()==='identity','Encoded stream response');
    const len=h.get('content-length');
    if(len!==undefined)need(/^\d+$/.test(len)&&Number(len)===total-start,'Stream Content-Length mismatch');
    if(status===206){
      const m=h.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
      need(m&&Number(m[1])===start&&Number(m[2])===total-1&&Number(m[3])===total,'Stream Content-Range mismatch');
    }else need(len!==undefined&&!h.has('content-range'),'Stream Content-Length required for HTTP 200');
  }
  function openRangeStream(item,start,cancelled,request=GM_xmlhttpRequest,idleMs=30000){
    const url=payloadUrl(item,item.allowHttp===true);
    need(url&&start>=0&&start<item.size,'Invalid stream target');
    return new Promise((resolve,reject)=>{
      let reader=null,handle=null,closed=false,opened=false,failure=null,abortPending=false;
      let connectTimer,poll,rejectRead=null;
      const abort=()=>{abortPending=true;try{handle?.abort();}catch{}};
      const close=(abortRequest=true)=>{
        if(closed)return;closed=true;clearTimeout(connectTimer);clearInterval(poll);
        if(abortRequest){if(reader){try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}}abort();}
      };
      const fail=e=>{if(closed)return;failure=e;if(rejectRead)rejectRead(e);close();if(!opened)reject(e);};
      const observe=r=>{if(!closed&&!cancelled())netFailed(r,url,{range:true,httpAvailable:!originalHttpCdn(url)&&!!originalHttpCdn(item.httpUrl)});};
      connectTimer=setTimeout(()=>fail(Error('Stream initialization unavailable')),25000);
      poll=setInterval(()=>{if(cancelled())fail(Error('Download cancelled'));},200);
      const startStream=r=>{
        if(closed||opened)return;
        try{
          if(!r?.response||typeof r.response.getReader!=='function'||!r.status||!r.finalUrl||!r.responseHeaders)throw Error('Stream initialization unavailable');
          streamHeaders(r,start,item.size,url);
          reader=r.response.getReader();opened=true;clearTimeout(connectTimer);
          resolve({
            async read(){
              if(failure)throw failure;
              let timer;
              try{
                const result=await Promise.race([reader.read(),new Promise((_,reject)=>{rejectRead=reject;timer=setTimeout(()=>reject(Error('Stream idle timeout')),idleMs);})]);
                if(failure)throw failure;
                return result;
              }catch(e){
                if(failure)throw failure;
                const error=e?.message==='Stream idle timeout'?e:Error('Stream interrupted');
                fail(error);throw error;
              }finally{rejectRead=null;clearTimeout(timer);}
            },
            close
          });
        }catch(e){fail(e);}
      };
      try{
        handle=request({method:'GET',url,anonymous:true,redirect:'error',responseType:'stream',timeout:0,headers:{Range:'bytes='+start+'-','Accept-Encoding':'identity'},
          onloadstart:startStream,
          onreadystatechange:r=>{if(!opened&&r.readyState===2&&r.status>0&&r.status!==206&&!(start===0&&r.status===200)){observe(r);fail(Error('Server did not honor HTTP Range (status '+r.status+')'));}},
          onload:()=>{if(!opened)fail(Error('Stream initialization unavailable'));},
          onerror:r=>{observe(r);fail(Error(opened?'Stream network error ('+rangeNetworkDetail(r,url)+')':payloadNetworkError('Stream',r,url)));},
          ontimeout:()=>fail(Error('Stream idle timeout')),
          onabort:()=>{if(!closed)fail(Error('Stream interrupted'));}});
      }catch(e){fail(Error('Stream initialization unavailable'));}
      if(abortPending)abort();
    });
  }
  async function* coalescedStream(session,remaining,cancelled,capacity=1024*1024){
    need(Number.isSafeInteger(remaining)&&remaining>0&&Number.isInteger(capacity)&&capacity>0&&capacity<=zipLimit,'Invalid stream size');
    let buffer=new Uint8Array(Math.min(capacity,remaining)),used=0,received=0,complete=false,emptySince=null,emptyCount=0;
    try{
      for(;;){
        need(!cancelled(),'Download cancelled');
        const result=await session.read();
        need(!cancelled(),'Download cancelled');
        if(result.done){need(received===remaining,'Stream ended early');break;}
        const b=result.value;
        need(ArrayBuffer.isView(b)&&Object.prototype.toString.call(b)==='[object Uint8Array]' ,'Invalid stream chunk');
        if(b.byteLength===0){
          if(emptySince===null)emptySince=Date.now();
          need(Date.now()-emptySince<30000,'Stream idle timeout');
          if(++emptyCount%32===0)await cancellableWait(1,cancelled);
          continue;
        }
        emptySince=null;emptyCount=0;
        need(b.byteLength<=remaining-received,'Download size mismatch');
        received+=b.byteLength;
        for(let p=0;p<b.byteLength;){
          const n=Math.min(buffer.length-used,b.byteLength-p);
          buffer.set(b.subarray(p,p+n),used);used+=n;p+=n;
          if(used===buffer.length){
            yield buffer;
            used=0;buffer=new Uint8Array(Math.min(capacity,Math.max(1,remaining-received+b.byteLength-p)));
          }
        }
      }
      if(used)yield buffer.subarray(0,used);
      complete=true;
    }finally{session.close(!complete);}
  }
  function transientStreamError(e){
    return ['Stream idle timeout','Stream interrupted','Stream ended early'].includes(e?.message)||transientNetworkDetail(String(e?.message||''),'Stream')||transientRangeError(e);
  }
  async function* downloadChunks(item,notify,cancelled,options={}){
    // Each successful read is yielded once. The async generator is resumed
    // only when its consumer has finished processing/writing that chunk.
    // A failed write terminates the archive; it is never retried here.
    const budget={requests:6*Math.ceil(item.size/zipLimit)+4,bytes:6*item.size+4*zipLimit};
    const makeSource=options.makeSource||rangeSource,renew=options.renew||(item=>renewPayload(item,revisionLocations,cancelled));
    let current=item,source=null,renewals=0,useStream=options.stream===true,reconnects=0,consecutive=0,lastRenewOffset=-1,stalledRenewals=0,lastRenewTime=0;
    const pause=ms=>cancellableWait(ms,cancelled,options.wait);
    const report=(mode,offset)=>options.onTransport?.({mode,offset,identity:item.identity});
    async function refresh(offset){
      need(!cancelled(),'Download cancelled');
      stalledRenewals=offset===lastRenewOffset?stalledRenewals+1:1;
      need(renewable(current)&&renewals<6&&stalledRenewals<=2,'Package URL renewal unavailable or limit reached');
      if(renewals){const delay=Math.max(0,2000-(Date.now()-lastRenewTime));if(delay)await pause(delay);}
      need(!cancelled(),'Download cancelled');
      renewals++;lastRenewOffset=offset;lastRenewTime=Date.now();report('Renewing URL',offset);
      const next=await renew(current);
      need(!cancelled(),'Download cancelled');
      current=next;source=null;
    }
    for(let p=0;p<item.size;){
      need(!cancelled(),'Download cancelled');
      const n=Math.min(zipLimit,item.size-p);
      if(renewable(current)&&urlExpired(payloadUrl(current,current.allowHttp===true),Date.now(),p===0?120000:30000))await refresh(p);
      if(useStream){
        const before=p;
        try{
          const session=await (options.openStream||openRangeStream)(current,p,cancelled);
          report('Streaming',p);
          for await(const chunk of coalescedStream(session,item.size-p,cancelled)){
            yield chunk;
            p+=chunk.length;notify(p,item.size);
          }
          need(p===item.size,'Stream size mismatch');return;
        }catch(e){
          if(cancelled())throw Error('Download cancelled');
          if(e?.message==='Stream initialization unavailable'&&p===before){report('Stream unavailable; Range fallback',p);useStream=false;continue;}
          if(p===item.size)throw e;
          if(renewalError(e)&&renewable(current)){await refresh(p);continue;}
          if(!transientStreamError(e))throw e;
          consecutive=p>before?1:consecutive+1;
          if(++reconnects>12||consecutive>3)throw e;
          report('Reconnecting stream',p);
          await pause(500*2**(consecutive-1));
          continue;
        }
      }
      if(!source){source=makeSource(current,budget,current.allowHttp===true,cancelled);report('Range chunks',p);}
      let b;
      try{b=await readWithRetry(()=>source.read(p,n),cancelled,options.wait);}
      catch(e){
        if(cancelled())throw Error('Download cancelled');
        if(!renewalError(e)||!renewable(current))throw e;
        await refresh(p);continue;
      }
      need(b instanceof Uint8Array&&b.length===n,'Invalid downloaded chunk');
      need(!cancelled(),'Download cancelled');
      yield b;
      p+=b.length;notify(p,item.size);
    }
  }
  function archiveManifest(items){
    const files=items.map(({file,sha256,identity})=>({file,sha256,identity}));
    const main=items[0];
    if(!main.targetArch)return {version:1,files};
    need(['x64','x86','arm64'].includes(main.targetArch),'Invalid installer target');
    const fallback=main.identity.split('_')[0];
    let name=typeof main.displayName==='string'?main.displayName.trim():'';
    // Store resource references are not user-facing labels. Exclude controls
    // and bidi overrides; never let metadata disguise the actual identity.
    if(!name||/^ms-resource:/i.test(name)||name.length>256||/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(name)||enc.encode(name).length>512)name=fallback;
    const displayNameUtf8=Array.from(enc.encode(name),x=>x.toString(16).padStart(2,'0')).join('');
    return main.mainKind==='store-msix'?{version:3,displayNameUtf8,target:main.targetArch,mainKind:'store-msix',files}:{version:2,displayNameUtf8,target:main.targetArch,files};
  }
  async function buildArchive(sink,stub,items,source,notify=()=>{},cancelled=()=>false){
    need(stub instanceof Uint8Array&&stub.length>=2&&stub[0]===77&&stub[1]===90,'Invalid native stub');
    need(items.length>0&&items.length<=128,'Invalid package plan size');
    await sink.write(stub);
    const zip=new ZipWriter(sink,stub.length);
    const metadata=enc.encode(JSON.stringify(archiveManifest(items)));
    need(metadata.length<=manifestLimit,'Manifest too large');
    await zip.add('manifest.json',metadata.length,[metadata],new Sha256().update(metadata).finish());
    const total=items.reduce((a,x)=>a+x.size,0);let completed=0;
    for(const item of items){
      need(!cancelled(),'Download cancelled');notify('Downloading '+item.identity,{received:completed,total,identity:item.identity});
      const replay=new RangeReplay(item.ranges||[],item.size);
      async function* checked(){
        for await(const b of source(item,(p,n)=>notify(item.identity+' '+Math.floor(p/n*100)+'%',{received:completed+p,total,identity:item.identity}),cancelled)){replay.add(b);yield b;}
        replay.finish();
      }
      await zip.add(item.file,item.size,checked(),item.sha256);
      completed+=item.size;notify('Verified '+item.identity,{received:completed,total,identity:item.identity});
    }
    need(!cancelled(),'Download cancelled');notify('Finalizing EXE…',{received:total,total});await zip.finish();need(!cancelled(),'Download cancelled');
  }
  // Native Window methods require a genuine Window receiver, not the
  // Tampermonkey sandbox proxy. Call synchronously from the user's click.
  function savePicker(pageWindow,options){
    need(pageWindow&&typeof pageWindow.showSaveFilePicker==='function','Chrome/Edge save picker required');
    return Reflect.apply(pageWindow.showSaveFilePicker,pageWindow,[options]);
  }
  const stubMachines={x64:[0x8664,0x20b],x86:[0x14c,0x10b],arm64:[0xaa64,0x20b]};
  function stubAvailable(arch,entries=EMBEDDED_STUB){
    return Object.hasOwn(stubMachines,arch)&&!!entries&&Object.hasOwn(entries,arch)&&entries[arch]?.encoding==='deflate-raw';
  }
  function verifyStubMachine(bytes,arch){
    need(Object.hasOwn(stubMachines,arch)&&bytes.length>=64&&bytes[0]===77&&bytes[1]===90,'Invalid native stub');
    const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),p=d.getUint32(60,true);
    need(p>=64&&p<=bytes.length-26&&d.getUint32(p,true)===0x4550,'Invalid native PE header');
    const [machine,magic]=stubMachines[arch];
    need(d.getUint16(p+4,true)===machine&&d.getUint16(p+24,true)===magic,'Native stub architecture mismatch');
  }
  async function nativeStub(arch='x64',entries=EMBEDDED_STUB,load=globalThis.StorePackLoadStub){
    need(stubAvailable(arch,entries),'Install a CI-built userscript containing the '+arch+' native stub');
    const e=entries[arch];
    need(Number.isInteger(e.size)&&e.size>=64&&e.size<8*1024*1024&&/^[a-f0-9]{64}$/.test(e.sha256||'') ,'Invalid native stub metadata');
    let packed;
    if(typeof e.base64==='string'){
      need(e.base64.length<=12*1024*1024,'Invalid native stub metadata');
      packed=Uint8Array.from(atob(e.base64),c=>c.charCodeAt(0));
    }else{
      need(typeof load==='function'&&e.resource==='engines/'+arch+'.deflate'&&Number.isInteger(e.packedSize)&&e.packedSize>0&&e.packedSize<=8*1024*1024,'Invalid native stub resource');
      packed=await load(e.resource,e.packedSize);
      need(packed instanceof Uint8Array&&packed.length===e.packedSize,'Invalid native stub resource length');
    }
    const reader=new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const b=new Uint8Array(e.size);let p=0,done=false;
    try{
      for(;;){
        const chunk=await reader.read();if(chunk.done)break;
        need(chunk.value.length<=b.length-p,'Native stub decompression limit exceeded');
        b.set(chunk.value,p);p+=chunk.value.length;
      }
      need(p===b.length&&new Sha256().update(b).finish()===e.sha256,'Native stub SHA-256 or size mismatch');
      verifyStubMachine(b,arch);done=true;return b;
    }finally{if(!done)await reader.cancel().catch(()=>{});reader.releaseLock();}
  }

  function officialCompatibility(item,arch){
    const a=String(item.architecture||'').toLowerCase();
    const normalized=({amd64:'x64',x64:'x64',x86:'x86',arm64:'arm64',aarch64:'arm64',neutral:'neutral'})[a];
    return !normalized?'unknown':normalized===arch||normalized==='neutral'?'match':'different';
  }
  const STORE_OFFLINE_INFO='ההתקנה נעשית מהקובץ, בלי חיבור לאינטרנט. בחלק מהאפליקציות, במחשב שאין בו עדיין רישיון מקומי, Windows עשוי לבקש אינטרנט לרגע בפתיחה הראשונה. אין צורך בתשלום או בחשבון לאפליקציות החינמיות שנבדקו.';
  const WIN32_LICENSE_INFO='מתקין רגיל, שאינו תלוי ברישיון של חנות מיקרוסופט (ClipSVC). ודאו שהוא מלא: יש מתקינים קטנים (Web Bootstrapper) שמורידים את האפליקציה תוך כדי ההתקנה.';
  function renderOfflineNotice(offers,store,win32,recommendation,lang='he'){
    store.hidden=!offers.compatible;store.textContent=store.hidden?'':uiText(STORE_OFFLINE_INFO,lang);
    win32.hidden=!offers.official.length;win32.textContent=win32.hidden?'':uiText(WIN32_LICENSE_INFO,lang);
    recommendation.hidden=!(offers.compatible&&offers.official.some(x=>x.compatibility==='match'));
    recommendation.textContent=recommendation.hidden?'':uiText('המחשב לא יתחבר לאינטרנט לעולם? עדיף לבחור במתקין של המפתח שמסומן כמתאים.',lang);
  }

  // Optional, bounded lookup of the Microsoft-maintained community catalog.
  // No code search, tokens, third-party index, arbitrary repository or installer download.
  const WINGET_API='https://api.github.com/repos/microsoft/winget-pkgs/';
  const WINGET_RAW='https://raw.githubusercontent.com/microsoft/winget-pkgs/';
  const wingetId=v=>typeof v==='string'&&v.length<=120&&/^[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9][A-Za-z0-9-]*){1,7}$/.test(v);
  const wingetVersion=v=>typeof v==='string'&&v.length<=64&&/^[0-9]+(?:\.[0-9]+){0,7}$/.test(v)&&v.split('.').every(x=>x.length<=9);
  const wingetNorm=v=>typeof v==='string'&&v.length<=256&&!/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(v)?v.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase():'';
  function wingetSafeUrl(raw){
    if(typeof raw!=='string'||raw.length>4096||/[\s\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\\]/u.test(raw))return null;
    const url=safeHttps(raw);if(!url)return null;
    const u=new URL(url);
    if(u.port||u.hash||!u.hostname.includes('.')||/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)||u.hostname.endsWith('.localhost')||u.hostname.endsWith('.local'))return null;
    return url;
  }
  const wingetFamily=v=>typeof v==='string'&&/^[A-Za-z0-9.-]{3,50}_[a-hj-km-np-tv-z0-9]{13}$/i.test(v);
  const wingetTypes=new Set(['exe','burn','msi','wix','inno','nullsoft','msix','appx']);
  const wingetFields=new Set(['PackageIdentifier','PackageVersion','ManifestType','ManifestVersion','Publisher','PackageName','PackageFamilyName','ProductId','InstallerType','Architecture','InstallerUrl','InstallerSha256','Scope','DownloadCommandProhibited','SignatureSha256','Authentication']);
  // Deliberately limited YAML subset. Never resolve aliases, tags, merges or
  // multiline/flow scalars for decision fields. Unknown nested data is ignored.
  function wingetScalar(raw){
    let s=raw.trim();
    if(s.startsWith("'")){
      const m=s.match(/^'((?:[^']|'')*)'(?:\s+#.*)?$/);need(m,'Unsupported Winget scalar');return m[1].replace(/''/g,"'");
    }
    if(s.startsWith('"')){
      const m=s.match(/^("(?:[^"\\]|\\.)*")(?:\s+#.*)?$/);need(m,'Unsupported Winget scalar');const v=JSON.parse(m[1]);need(typeof v==='string','Invalid Winget scalar');return v;
    }
    s=s.replace(/\s+#.*$/,'').trim();
    need(s&&!/^[!&*|>{}\[\]@]|^[-?:]\s|:\s|^(?:null|~)$/i.test(s),'Unsupported Winget scalar');
    return s;
  }
  function parseWingetYaml(raw){
    need(typeof raw==='string'&&raw.length<=256*1024&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\t]/.test(raw),'Invalid Winget YAML');
    const root=Object.create(null),installers=[];let inList=false,listIndent=null,itemIndent=null,item=null,skipRoot=false,skipItem=false;
    function put(obj,key,value){
      need(key!=='<<'&&!Object.hasOwn(obj,key),'Duplicate or merged Winget key');
      obj[key]=wingetFields.has(key)?wingetScalar(value):null;
    }
    for(const line of raw.replace(/^\uFEFF/,'').split(/\r?\n/)){
      if(!line.trim()||/^\s*#/.test(line))continue;
      need(!/^\s*(?:---|\.\.\.|%|<<\s*:)/.test(line),'Unsupported Winget YAML document');
      const indent=line.match(/^ */)[0].length,body=line.slice(indent);
      const dash=body.match(/^-\s+([A-Za-z][A-Za-z0-9]*):\s*(.*)$/);
      const field=body.match(/^([A-Za-z][A-Za-z0-9]*):\s*(.*)$/);
      if(inList&&dash&&(listIndent===null||indent===listIndent)){
        if(listIndent===null){need(indent<=2,'Invalid Winget installer indent');listIndent=indent;}
        need(installers.length<64,'Too many Winget installers');
        item=Object.create(null);installers.push(item);itemIndent=indent+2;skipItem=false;put(item,dash[1],dash[2]);continue;
      }
      if(indent===0&&skipRoot&&!inList&&/^-(?:\s|$)/.test(body))continue;
      if(indent===0){
        need(field,'Unsupported Winget root key');
        inList=false;item=null;skipRoot=false;
        if(field[1]==='Installers'){
          need(!Object.hasOwn(root,'Installers')&&!field[2].replace(/#.*$/,'').trim(),'Invalid Winget installer list');
          root.Installers=null;inList=true;listIndent=null;continue;
        }
        put(root,field[1],field[2]);skipRoot=!wingetFields.has(field[1]);continue;
      }
      if(inList){
        need(item&&indent>=itemIndent,'Invalid Winget installer structure');
        if(indent===itemIndent&&skipItem&&/^-(?:\s|$)/.test(body))continue;
        if(indent===itemIndent){need(field,'Unsupported Winget installer key');put(item,field[1],field[2]);skipItem=!wingetFields.has(field[1]);}
        else need(skipItem,'Unexpected nested Winget decision field');
      }else need(skipRoot,'Unexpected nested Winget decision field');
    }
    need(wingetId(root.PackageIdentifier)&&wingetVersion(root.PackageVersion)&&/^1\.\d+\.\d+$/.test(root.ManifestVersion||''),'Invalid Winget manifest identity/version');
    need(['installer','defaultLocale','singleton'].includes(root.ManifestType),'Invalid Winget manifest type');
    if(root.ManifestType!=='defaultLocale')need(installers.length>0,'Missing Winget installers');
    return {root,installers};
  }
  function wingetMatch(row,root,locale,target){
    const family=row.PackageFamilyName??root.PackageFamilyName,product=row.ProductId??root.ProductId;
    if(family&&(!wingetFamily(family)||!target.family||wingetNorm(family)!==wingetNorm(target.family)))return 0;
    if(product&&(!validId(product)||product.toUpperCase()!==target.id.toUpperCase()))return 0;
    if(family)return 3;
    if(product)return 2;
    const publisher=wingetNorm(locale?.Publisher),name=wingetNorm(locale?.PackageName);
    return publisher&&name&&publisher===wingetNorm(target.publisher)&&name===wingetNorm(target.title)?1:0;
  }
  function wingetInstallerRows(parsed,locale,target){
    const {root,installers}=parsed;
    if(!['installer','singleton'].includes(root.ManifestType))return [];
    if(locale&&(locale.PackageIdentifier!==root.PackageIdentifier||locale.PackageVersion!==root.PackageVersion||!['defaultLocale','singleton'].includes(locale.ManifestType)))return [];
    const out=[];
    for(const row of installers){
      const get=k=>row[k]??root[k],type=get('InstallerType'),arch=get('Architecture'),scope=get('Scope')||'unknown';
      const url=wingetSafeUrl(get('InstallerUrl')),hash=get('InstallerSha256'),match=wingetMatch(row,root,locale,target);
      // Never inherit URL or hash across installer records; skip authentication
      // and download-prohibited entries, and mismatched architectures.
      if(!match||!wingetTypes.has(type)||![target.arch,'neutral'].includes(arch)||!['user','machine','unknown'].includes(scope)||
         !row.InstallerUrl||!row.InstallerSha256||!url||new URL(url).port||new URL(url).hash||! /^[a-f0-9]{64}$/i.test(hash||'')||
         (root.DownloadCommandProhibited&&root.DownloadCommandProhibited!=='false')||(row.DownloadCommandProhibited&&row.DownloadCommandProhibited!=='false')||
         Object.hasOwn(root,'Authentication')||Object.hasOwn(row,'Authentication'))continue;
      out.push({id:root.PackageIdentifier,version:root.PackageVersion,type,arch,scope,url,sha256:hash.toLowerCase(),match,signatureUnknown:['msix','appx'].includes(type)});
    }
    return out;
  }
  function wingetPath(id){need(wingetId(id),'Invalid Winget identifier');return 'manifests/'+id[0].toLowerCase()+'/'+id.split('.').join('/');}
  function wingetCandidateIds(target,manual=''){
    if(manual){need(wingetId(manual),'Invalid Winget identifier');return [manual];}
    const ids=[];
    if(wingetFamily(target.family)){const name=target.family.split('_')[0];if(wingetId(name))ids.push(name);}
    // Candidate path only, never identity evidence. No fuzzy title matching.
    const p=(target.publisher||'').replace(/ /g,''),n=(target.title||'').replace(/ /g,'');
    if(wingetId(p+'.'+n))ids.push(p+'.'+n);
    return [...new Map(ids.map(x=>[x.toLowerCase(),x])).values()].slice(0,2);
  }
  function wingetEndpoint(url){
    try{
      const u=new URL(url);
      if(u.href!==url||u.protocol!=='https:'||u.username||u.password||u.port||u.hash)return false;
      if(url===WINGET_API+'git/ref/heads/master')return true;
      const safePart='[A-Za-z0-9][A-Za-z0-9.-]{0,119}';
      if(url.startsWith(WINGET_API+'contents/manifests/')){
        return new RegExp('^/repos/microsoft/winget-pkgs/contents/manifests/[a-z0-9](?:/'+safePart+'){0,9}$').test(u.pathname)&&/^\?ref=[a-f0-9]{40}$/.test(u.search)&&!u.pathname.split('/').some(x=>x==='.'||x==='..');
      }
      return url.startsWith(WINGET_RAW)&&new RegExp('^/microsoft/winget-pkgs/[a-f0-9]{40}/manifests/[a-z0-9](?:/'+safePart+'){2,10}\\.yaml$').test(u.pathname)&&!u.search;
    }catch{return false;}
  }
  function wingetFetch(url){
    need(wingetEndpoint(url),'Disallowed Winget endpoint');
    if(typeof globalThis.StorePackWingetFetch==='function')return globalThis.StorePackWingetFetch(url);
    return new Promise((resolve,reject)=>{
      GM_xmlhttpRequest({method:'GET',url,anonymous:true,redirect:'error',timeout:15000,headers:{Accept:'application/json, text/plain'},onload:r=>{
        if(r.finalUrl!==url||typeof r.responseText!=='string'||r.responseText.length>2*1024*1024){reject(Error('Winget response rejected'));return;}
        resolve({status:r.status,text:r.responseText});
      },onerror:()=>reject(Error('Winget network unavailable')),ontimeout:()=>reject(Error('Winget timeout')),onabort:()=>reject(Error('Winget cancelled'))});
    });
  }
  const WINGET_TTL=8*60*60*1000,WINGET_HOUR=60*60*1000;
  // Tampermonkey private storage or extension-owned localStorage; never a
  // Microsoft Store page's localStorage. Memory fallback for blocked storage.
  const wingetMemory=new Map(),wingetPending=new Map();let wingetActive=false;
  const wingetStorage={
    get(k){try{if(typeof GM_getValue==='function')return GM_getValue(k,null);if(typeof globalThis.StorePackWingetFetch==='function')return JSON.parse(localStorage.getItem(k));}catch{}return wingetMemory.get(k)||null;},
    set(k,v){try{if(typeof GM_setValue==='function'){GM_setValue(k,v);return;}if(typeof globalThis.StorePackWingetFetch==='function'){localStorage.setItem(k,JSON.stringify(v));return;}}catch{}if(wingetMemory.size>=64)wingetMemory.delete(wingetMemory.keys().next().value);wingetMemory.set(k,v);}
  };
  async function lookupWinget(target,manual='',fetcher=wingetFetch,storage=wingetStorage,now=()=>Date.now()){
    need(validId(target.id)&&['x64','x86','arm64'].includes(target.arch),'Invalid Winget target');
    const ids=wingetCandidateIds(target,manual),key='winget-v1:'+JSON.stringify([target.id,target.family||'',target.publisher||'',target.title||'',target.arch,ids]);
    const cached=storage.get(key),t=now();
    if(cached&&cached.at<=t&&t-cached.at<WINGET_TTL&&Array.isArray(cached.rows)&&cached.rows.length<=8&&cached.rows.every(x=>wingetId(x.id)&&wingetVersion(x.version)&&wingetTypes.has(x.type)&&[target.arch,'neutral'].includes(x.arch)&&wingetSafeUrl(x.url)===x.url&&/^[a-f0-9]{64}$/.test(x.sha256)&&/^[a-f0-9]{40}$/.test(x.revision)&&[1,2,3].includes(x.match)&&x.signatureUnknown===['msix','appx'].includes(x.type)))return {rows:cached.rows,cached:true,limited:true};
    if(wingetPending.has(key))return wingetPending.get(key);
    if(wingetActive)throw Error('Winget lookup already running');
    const task=(async()=>{
      wingetActive=true;
      let count=0;
      async function get(url,missing=false){
        need(wingetEndpoint(url),'Disallowed Winget endpoint');
        const time=now();let budget=storage.get('winget-budget-v1')||{};
        if(budget.until>time)throw Error('Winget rate limit');
        if(!Number.isFinite(budget.start)||time<budget.start||time-budget.start>=WINGET_HOUR)budget={start:time,count:0};
        if(++count>16||(budget.count||0)>=40)throw Error('Winget local request limit');
        storage.set('winget-budget-v1',{...budget,count:(budget.count||0)+1});
        const r=await fetcher(url);
        if(r.status===403||r.status===429){storage.set('winget-budget-v1',{...budget,count:(budget.count||0)+1,until:time+WINGET_HOUR});throw Error('Winget rate limit');}
        if(r.status===404&&missing)return null;
        need(r.status===200&&typeof r.text==='string'&&r.text.length<=2*1024*1024,'Winget repository unavailable');
        return r.text;
      }
      if(!ids.length){storage.set(key,{at:t,rows:[]});return {rows:[],cached:false,limited:true};}
      const head=JSON.parse(await get(WINGET_API+'git/ref/heads/master')),sha=head?.object?.sha;
      need(head.ref==='refs/heads/master'&&head.object.type==='commit'&&/^[a-f0-9]{40}$/.test(sha||''),'Invalid Winget repository revision');
      const contents=async path=>{const raw=await get(WINGET_API+'contents/'+path+'?ref='+sha,true);if(raw===null)return null;const rows=JSON.parse(raw);need(Array.isArray(rows)&&rows.length<1000,'Winget directory incomplete');return rows;};
      const matches=[];
      for(const id of ids){
        let path=wingetPath(id),listing=await contents(path);
        // Resolve case only via exact directory segment equality. Bounded,
        // never recurse over the catalog or infer identity from a directory.
        if(!listing&&!manual){
          const segments=id.split('.');path='manifests/'+id[0].toLowerCase();
          for(const segment of segments){
            const dirs=await contents(path);const exact=dirs?.filter(x=>x.type==='dir'&&typeof x.name==='string'&&x.name.toLowerCase()===segment.toLowerCase()&&x.path===path+'/'+x.name)||[];
            if(exact.length!==1){path=null;break;}path=exact[0].path;
          }
          if(path)listing=await contents(path);
        }
        if(!listing)continue;
        const versions=listing.filter(x=>x.type==='dir'&&wingetVersion(x.name)&&x.path===path+'/'+x.name);
        versions.sort((a,b)=>{const av=a.name.split('.').map(Number),bv=b.name.split('.').map(Number);for(let i=0;i<8;i++){const d=(bv[i]||0)-(av[i]||0);if(d)return d;}return b.name.localeCompare(a.name);});
        if(!versions.length)continue;
        const v=versions[0].name,actualId=path.split('/').slice(2).join('.');
        need(wingetId(actualId),'Invalid Winget package path');
        const prefix=WINGET_RAW+sha+'/'+path+'/'+v+'/'+actualId;
        let raw=await get(prefix+'.installer.yaml',true);
        if(raw===null)raw=await get(prefix+'.yaml',true);
        if(raw===null)continue;
        const parsed=parseWingetYaml(raw);
        need(parsed.root.PackageIdentifier===actualId&&parsed.root.PackageVersion===v,'Winget path identity mismatch');
        let locale=parsed.root.ManifestType==='singleton'?parsed.root:null;
        if(!locale&&target.publisher&&target.title&&!wingetInstallerRows(parsed,null,target).length){
          const loc=await get(prefix+'.locale.en-US.yaml',true);
          if(loc!==null){locale=parseWingetYaml(loc).root;need(locale.ManifestType==='defaultLocale'&&locale.PackageIdentifier===actualId&&locale.PackageVersion===v,'Winget locale identity mismatch');}
        }
        const rows=wingetInstallerRows(parsed,locale,target).map(x=>({...x,revision:sha}));
        if(rows.length)matches.push(rows);
      }
      const best=Math.max(0,...matches.flat().map(x=>x.match)),groups=matches.filter(rows=>rows.some(x=>x.match===best));
      // Equal-strength different package IDs are ambiguous; no alternative.
      const rows=groups.length===1?groups[0].filter(x=>x.match===best).sort((a,b)=>Number(b.arch===target.arch)-Number(a.arch===target.arch)).slice(0,8):[];
      storage.set(key,{at:t,rows});return {rows,cached:false,limited:true};
    })();
    wingetPending.set(key,task);
    try{return await task;}finally{wingetPending.delete(key);wingetActive=false;}
  }
  function wingetHashCommand(hash){
    need(/^[a-f0-9]{64}$/.test(hash),'Invalid Winget digest');
    return "(Get-FileHash -Algorithm SHA256 -LiteralPath (Read-Host 'Installer path')).Hash -ieq '"+hash+"'";
  }
  function catalogPublisher(body,source){
    const p=source==='DisplayCatalog'?body?.Product:body?.Payload;
    const values=[p?.PublisherName,p?.Publisher,...arr(p?.LocalizedProperties).map(x=>x?.PublisherName)].filter(x=>typeof x==='string'&&wingetNorm(x));
    return new Set(values.map(wingetNorm)).size===1?safeDisplayName(values[0]):'';
  }

  function encryptedVisibility(offers){return {warning:!!offers.encryptedOnly,details:!!offers.encrypted&&!offers.encryptedOnly};}
  function renderEncryptedNotice(offers,warning,details,lang='he'){
    const state=encryptedVisibility(offers);
    warning.hidden=!state.warning;details.hidden=!state.details;
    warning.textContent=state.warning?uiText('האפליקציה הזו מוגנת בהצפנה של החנות, ולכן אי אפשר להכין לה קובץ התקנה. אפשר להתקין אותה רק דרך חנות מיקרוסופט.',lang):'';
    details.textContent=state.details?uiText('נמצאו גם חבילות מוצפנות שאינן כלולות במתקין.',lang):'';
  }
  function classifyOffers(installers,files,family,arch){
    const official=installers.filter(x=>x.kind==='win32'&&safeHttps(x.url)).map(x=>({...x,compatibility:officialCompatibility(x,arch)})).sort((a,b)=>({match:0,unknown:1,different:2})[a.compatibility]-({match:0,unknown:1,different:2})[b.compatibility]);
    const main=files.filter(x=>x.kind==='msix'&&x.url);
    // A dependency alone must not turn an encrypted product into a supported one.
    const compatible=mainChoices(main,family,arch);
    const encrypted=files.filter(x=>x.kind==='encrypted'&&(!family||matchesFamily(x.identifier,family)));
    return {official,main,compatible:compatible.length,encrypted:encrypted.length,
      encryptedOnly:!!family&&encrypted.length>0&&compatible.length===0};
  }
  const UI_STRINGS=[
    [
      "יצירת מתקין אופליין",
      "Create offline installer"
    ],
    [
      "מתקין אופליין",
      "Offline installer"
    ],
    [
      "סגור",
      "Close"
    ],
    [
      "יצירת קובץ EXE אחד עם החבילות הנדרשות. התאימות והרישוי תלויים באפליקציה.",
      "Create one EXE with the required packages. Compatibility and licensing depend on the app."
    ],
    [
      "איתור האפליקציה",
      "Find the app"
    ],
    [
      "מזהה את סוג מחשב היעד…",
      "Detecting target architecture…"
    ],
    [
      "אתר חבילות בחנות",
      "Find Store packages"
    ],
    [
      "מתקינים מקוריים לפי נתוני החנות",
      "Original installers from Store metadata"
    ],
    [
      "חפש מתקין עצמאי מהמפתח (Winget)",
      "Find standalone developer installer (Winget)"
    ],
    [
      "מזהה Winget ידני (לא חובה)",
      "Manual Winget identifier (optional)"
    ],
    [
      "החיפוש מוגבל לנתיבים מדויקים במאגר הרשמי; גם מזהה ידני מחייב התאמה למטא־דאטה של החנות.",
      "Search is limited to exact repository paths; a manual identifier still requires a match to Store metadata."
    ],
    [
      "הגדרות ופרטי איתור",
      "Settings and discovery details"
    ],
    [
      "שוק",
      "Market"
    ],
    [
      "ארצות הברית (US)",
      "United States (US)"
    ],
    [
      "ישראל (IL)",
      "Israel (IL)"
    ],
    [
      "בריטניה (GB)",
      "United Kingdom (GB)"
    ],
    [
      "קנדה (CA)",
      "Canada (CA)"
    ],
    [
      "אוסטרליה (AU)",
      "Australia (AU)"
    ],
    [
      "גרמניה (DE)",
      "Germany (DE)"
    ],
    [
      "צרפת (FR)",
      "France (FR)"
    ],
    [
      "ארכיטקטורת מחשב היעד (ניתן לשנות למחשב אחר)",
      "Target architecture (can select another PC)"
    ],
    [
      "גרסת Windows",
      "Windows version"
    ],
    [
      "גרסה מותאמת אישית",
      "Custom version"
    ],
    [
      "מספר גרסת Windows",
      "Windows version number"
    ],
    [
      "בחירת גרסה ותלויות",
      "Select version and dependencies"
    ],
    [
      "אפשר מעבר ל-HTTP מקורי ממיקרוסופט אם HTTPS נכשל בתעבורה. HTTP אינו מוצפן; אימות SHA-256 חובה.",
      "Allow original Microsoft HTTP only if HTTPS transport fails. HTTP is unencrypted; SHA-256 verification is required."
    ],
    [
      "השתמש בקישורי HTTP מקוריים שפורסמו על ידי Microsoft, כאשר קיימים. HTTP אינו מוצפן; אימות SHA-256 חובה. נדרשת הרשאת דפדפן נפרדת.",
      "Use original HTTP links published by Microsoft when available. HTTP is unencrypted; SHA-256 verification is required. Separate browser permission is required."
    ],
    [
      "בחר גרסה ותלויות אוטומטית",
      "Select version and dependencies automatically"
    ],
    [
      "בחר גרסה מתאימה כדי להמשיך.",
      "Select a compatible version to continue."
    ],
    [
      "בחירה ידנית ואבחון מתקדם",
      "Manual selection and advanced diagnostics"
    ],
    [
      "חבילה ראשית",
      "Main package"
    ],
    [
      "בדוק תלויות",
      "Check dependencies"
    ],
    [
      "בדיקת חיבור",
      "Test connection"
    ],
    [
      "הורדה בזרם רציף (ניסיוני; מעבר למקטעים אם אינו נתמך)",
      "Streaming download (experimental; chunk fallback if unsupported)"
    ],
    [
      "שמירת המתקין",
      "Save installer"
    ],
    [
      "הורד קובץ EXE",
      "Download EXE"
    ],
    [
      "ביטול",
      "Cancel"
    ],
    [
      "המתקין החיצוני אינו חתום. Windows מבצע את בדיקות החתימה והמדיניות של החבילות.",
      "The outer installer is unsigned. Windows enforces package signatures and policy."
    ],
    [
      "מחפש במאגר Winget…",
      "Searching Winget repository…"
    ],
    [
      "מהמטמון · ",
      "Cached · "
    ],
    [
      "נמצאה התאמה לפי מזהים מדויקים.",
      "Exact identity match found."
    ],
    [
      "לא נמצאה חלופה חד-משמעית בחיפוש המוגבל. ניתן לנסות מזהה Winget מדויק.",
      "No unambiguous alternative found in the bounded search. Try an exact Winget identifier."
    ],
    [
      "גרסת מפתח אפשרית (Winget) — סוג החתימה והרישוי לא אומתו",
      "Possible developer version (Winget) — signature and licensing not verified"
    ],
    [
      "גרסת מפתח לפי Winget — מתקין Win32, ללא תלות ברישוי Microsoft Store (ClipSVC) בשלב ההתקנה",
      "Developer version listed by Winget — Win32 installer, no Store (ClipSVC) licensing dependency for installation"
    ],
    [
      "MSIX/Appx: יש לבדוק חתימה ורישוי ב-Windows; אין הבטחת אופליין.",
      "MSIX/Appx: verify signature and licensing in Windows; offline operation is not guaranteed."
    ],
    [
      "גם מתקיני MSI/Inno/Nullsoft עשויים להוריד רכיבים. EXE/Burn עשוי להיות Web Bootstrapper. רישוי האפליקציה עצמה לא אומת.",
      "MSI/Inno/Nullsoft may also fetch components. EXE/Burn may be web bootstrappers. App licensing is unverified."
    ],
    [
      "קישור HTTPS למתקין לפי המניפסט",
      "HTTPS installer link from manifest"
    ],
    [
      "הועתק",
      "Copied"
    ],
    [
      "העתקה נכשלה",
      "Copy failed"
    ],
    [
      "מניפסט Winget · commit ",
      "Winget manifest · commit "
    ],
    [
      " · התאמה: ",
      " · Match: "
    ],
    [
      "SHA-256 מתוך מניפסט המאגר, לא אומת מול הקובץ שהורד. בדוק חתימת יצרן לפני הפעלה.",
      "Expected SHA-256 from the repository manifest, not verified against downloaded bytes. Verify the publisher signature before running."
    ],
    [
      "העתק SHA-256",
      "Copy SHA-256"
    ],
    [
      "העתק פקודת PowerShell",
      "Copy PowerShell command"
    ],
    [
      "מכסת GitHub מוגבלת כעת. אפשר לנסות מאוחר יותר; הורדת Store אינה מושפעת.",
      "GitHub rate limit reached. Try later; Store downloads are unaffected."
    ],
    [
      "חיפוש Winget אינו זמין או שהמניפסט אינו נתמך. הורדת Store אינה מושפעת.",
      "Winget search unavailable or manifest unsupported. Store downloads are unaffected."
    ],
    [
      "יש לבדוק את הגרסה והתלויות לפני יצירת EXE.",
      "Check version and dependencies before creating an EXE."
    ],
    [
      "מוכן ליצירת מתקין · ",
      "Ready to create installer · "
    ],
    [
      " חבילות · ",
      " packages · "
    ],
    [
      " חבילות משאבים בתוך ה-Bundle; ניתן לבחור בהתקנת כל המשאבים בחלון ההתקנה",
      " resource packages in the bundle; install-all-resources is available in the installer"
    ],
    [
      " · שפות שזוהו: ",
      " · Detected languages: "
    ],
    [
      " · משאבים חיצוניים או חסרים אינם מותקנים בגרסה זו; ייתכן שחסרה שפה או תצוגה.",
      " · External or missing resources are not installed; a language or display resource may be missing."
    ],
    [
      "השוק השתנה. יש לאתר חבילות מחדש.",
      "Market changed. Find packages again."
    ],
    [
      "זיהוי משפחה חסר — בחירה ידנית.",
      "Package family unknown — manual selection."
    ],
    [
      "מיון לפי תאריך עדכון FE3 ולאחר מכן מספר גרסה.",
      "Sorted by FE3 update date, then version."
    ],
    [
      "חסרים תאריכי FE3 — מיון לפי מספר גרסה; סדר העדכניות אינו ידוע.",
      "FE3 dates missing — sorted by version; recency not established."
    ],
    [
      "חלק מתאריכי FE3 חסרים. לא ניתן לקבוע מהי הגרסה החדשה ביותר; בחר חבילה ידנית.",
      "Some FE3 dates are missing. The newest package cannot be determined; choose manually."
    ],
    [
      "תאריך לא ידוע",
      "Date unknown"
    ],
    [
      "העתק דוח אבחון",
      "Copy sanitized diagnostic report"
    ],
    [
      "מבטל את בדיקת החבילות…",
      "Cancelling package inspection…"
    ],
    [
      "Mixed FE3 update dates; choose a main package manually",
      "Mixed FE3 update dates; choose a main package manually"
    ],
    [
      "לא נמצאה חבילה ראשית מתאימה לארכיטקטורה שנבחרה.",
      "No compatible main package for selected architecture."
    ],
    [
      "יעד Windows השתנה. יש לאתר חבילות מחדש.",
      "Windows target changed. Find packages again."
    ],
    [
      "בחירה ידנית",
      "Manual selection"
    ],
    [
      "זוהה אוטומטית",
      "Automatically detected"
    ],
    [
      "זיהוי משוער",
      "Estimated"
    ],
    [
      "ברירת מחדל — נא לוודא התאמה",
      "Default — verify compatibility"
    ],
    [
      "מחשב היעד: ",
      "Target PC: "
    ],
    [
      ". אפשר לשנות בהגדרות.",
      ". Change in settings."
    ],
    [
      "לא נמצא מנוע התקנה מתאים בבנייה זו.",
      "No compatible installer engine in this build."
    ],
    [
      "בודק 4 בתים מכל מסלול מורשה…",
      "Checking four bytes from each allowed route…"
    ],
    [
      "מבטל את ההורדה…",
      "Cancelling download…"
    ],
    [
      " MiB/s בממוצע",
      " MiB/s average"
    ],
    [
      "מסיים שמירה…",
      "Finalizing save…"
    ],
    [
      "קובץ ההתקנה נשמר. Windows יבדוק את החתימות, הרישוי והתאימות.",
      "Installer saved. Windows will check signatures, licensing and compatibility."
    ],
    [
      "השמירה בוטלה. לא נשמר מתקין חדש.",
      "Save cancelled. No new installer saved."
    ],
    [
      "השמירה נכשלה: ",
      "Save failed: "
    ],
    [
      "קורא את נתוני החבילות…",
      "Reading package metadata…"
    ],
    [
      "המתקין מוכן ליצירה. התאימות והרישוי ייבדקו ב-Windows.",
      "Installer ready to create. Windows will check compatibility and licensing."
    ],
    [
      "לא ניתן ליצור מתקין: ",
      "Cannot create installer: "
    ],
    [
      "בדיקת התלויות נכשלה: ",
      "Dependency check failed: "
    ],
    [
      "המתקין מוכן ליצירה. התקנה ללא אינטרנט טרם אומתה.",
      "Installer ready to create. Offline deployment has not been verified."
    ],
    [
      "בחירה אוטומטית נכשלה: ",
      "Automatic selection failed: "
    ],
    [
      "מאתר חבילות במיקרוסופט…",
      "Finding Microsoft packages…"
    ],
    [
      "בודק את שרתי Microsoft…",
      "Checking Microsoft endpoints…"
    ],
    [
      "ההורדה בוטלה",
      "Download cancelled"
    ],
    [
      "מתקין ",
      "Installer "
    ],
    [
      "לא ידוע",
      "Unknown"
    ],
    [
      "גרסה לא ידועה",
      "Unknown version"
    ],
    [
      "תואם לארכיטקטורת היעד",
      "Matches target architecture"
    ],
    [
      "תאימות לא ידועה",
      "Compatibility unknown"
    ],
    [
      "ארכיטקטורה אחרת",
      "Different architecture"
    ],
    [
      "SHA-256 (להעתקה ידנית)",
      "SHA-256 (copy manually)"
    ],
    [
      " · אין SHA-256 בקטלוג",
      " · No SHA-256 in catalog"
    ],
    [
      "נמצאו חבילות מועמדות ליצירת מתקין.",
      "Installer package candidates found."
    ],
    [
      "נמצאו קישורים למתקינים מקוריים.",
      "Original installer links found."
    ],
    [
      "לא ניתן ליצור מתקין עבור החבילות המוצפנות.",
      "Cannot create an installer for encrypted packages."
    ],
    [
      "איתור חבילות נכשל. אפשר לעיין בפרטי האיתור.",
      "Package discovery failed. See discovery details."
    ],
    [
      "לא נמצאו חבילות מתאימות ליצירת מתקין.",
      "No compatible installer packages found."
    ],
    [
      "לא זוהתה משפחת חבילות חד-משמעית (",
      "No unambiguous package family ("
    ],
    [
      "). יש לבחור ידנית.",
      "). Select manually."
    ],
    [
      "איתור החבילות נכשל: ",
      "Package discovery failed: "
    ],
    [
      "המחשב לא יתחבר לאינטרנט לעולם? עדיף לבחור במתקין של המפתח שמסומן כמתאים.",
      "Will the PC never be online? Prefer the developer installer marked as matching."
    ],
    [
      "האפליקציה הזו מוגנת בהצפנה של החנות, ולכן אי אפשר להכין לה קובץ התקנה. אפשר להתקין אותה רק דרך חנות מיקרוסופט.",
      "This app is protected by Store encryption, so an installer file cannot be prepared. It can be installed only through Microsoft Store."
    ],
    [
      "נמצאו גם חבילות מוצפנות שאינן כלולות במתקין.",
      "Additional encrypted packages are excluded from the installer."
    ],
    [
      "הרשאת HTTP לא ניתנה. ההורדה תשתמש ב-HTTPS בלבד.",
      "HTTP permission denied. Downloads will use HTTPS only."
    ],
    [
      "בקשת הרשאת HTTP נכשלה.",
      "HTTP permission request failed."
    ],
    [
      "שפה / Language",
      "Language / שפה"
    ],
    [
      "שינוי שפה מאפס את תוצאות האיתור.",
      "Changing language resets discovery results."
    ],
    [
      "הורדה פעילה; לא ניתן להחליף שפה כעת.",
      "An operation is active; language cannot be changed now."
    ],
    [
      "בודק גרסה ",
      "Checking version "
    ],
    [
      "קורא ",
      "Inspecting "
    ],
    [
      " מניפסטים…",
      " manifests…"
    ],
    [
      "מוריד ",
      "Downloading "
    ],
    [
      "אומת ",
      "Verified "
    ],
    [
      "מסיים יצירת EXE…",
      "Finalizing EXE…"
    ],
    [
      "Windows installer",
      "Windows installer"
    ],
    [
      "חידוש כתובת",
      "Renewing URL"
    ],
    [
      "הזרמה",
      "Streaming"
    ],
    [
      "הזרמה לא זמינה; מעבר למקטעים",
      "Stream unavailable; Range fallback"
    ],
    [
      "חיבור מחדש לזרם",
      "Reconnecting stream"
    ],
    [
      "מקטעי Range",
      "Range chunks"
    ],
    [
      "ההתקנה נעשית מהקובץ, בלי חיבור לאינטרנט. בחלק מהאפליקציות, במחשב שאין בו עדיין רישיון מקומי, Windows עשוי לבקש אינטרנט לרגע בפתיחה הראשונה. אין צורך בתשלום או בחשבון לאפליקציות החינמיות שנבדקו.",
      "Installation uses the file only, without internet. For some apps, a PC with no local license yet may need a brief online license check at first launch. The free apps tested needed no payment or account."
    ],
    [
      "מתקין רגיל, שאינו תלוי ברישיון של חנות מיקרוסופט (ClipSVC). ודאו שהוא מלא: יש מתקינים קטנים (Web Bootstrapper) שמורידים את האפליקציה תוך כדי ההתקנה.",
      "A regular installer that does not depend on Microsoft Store licensing (ClipSVC). Make sure it is complete: some small installers (web bootstrappers) download the app while installing."
    ],
    [
      "יצירת מתקין עצמאי לאפליקציות נתמכות מחנות Microsoft",
      "Create a standalone installer for supported Microsoft Store apps"
    ],
    [
      "קישור לדף האפליקציה או מזהה מוצר",
      "App page URL or product ID"
    ],
    [
      "פתח אפליקציה",
      "Open app"
    ],
    [
      "אפשר גם לפתוח דף אפליקציה בחנות וללחוץ על סמל התוסף. אין צורך ב־Tampermonkey.",
      "You can also open a Store app page and click the extension icon. Tampermonkey is not required."
    ],
    [
      "פתיחת Microsoft Store",
      "Open Microsoft Store"
    ],
    [
      "איך זה עובד?",
      "How does it work?"
    ],
    [
      "בחרו אפליקציה, אתרו חבילות, בדקו תלויות ושמרו מתקין EXE אחד. אין שרת צד שלישי ואין איסוף היסטוריית גלישה. Windows בודק חתימות, רישוי ותאימות; לא כל אפליקציה נתמכת.",
      "Select an app, find packages, check dependencies and save one EXE. No third-party server or browsing-history collection. Windows enforces signatures, licensing and compatibility; not every app is supported."
    ],
    [
      "פרויקט עצמאי, ללא קשר רשמי ל־Microsoft. גרסת מועמדת לבדיקות.",
      "Independent project, not affiliated with Microsoft. Release candidate for testing."
    ],
    [
      "יש להזין קישור תקין מחנות Microsoft או מזהה מוצר.",
      "Enter a valid Microsoft Store link or product ID."
    ]
  ];

  const uiLookup=new Map(UI_STRINGS.flatMap(pair=>[[pair[0],pair],[pair[1],pair]]));
  function uiText(value,lang='he'){
    return uiLookup.get(value)?.[lang==='en'?1:0]??value;
  }
  function uiLanguage(browserLanguage,stored){
    return stored==='he'||stored==='en'?stored:/^he(?:-|$)/i.test(browserLanguage||'')?'he':'en';
  }
  function uiDiagnostic(value,lang){
    const msg=String(value);
    if(uiLookup.has(msg))return uiText(msg,lang);
    for(const prefix of ['Checking version ','Inspecting ','Downloading ','Verified '])
      if(msg.startsWith(prefix))return uiText(prefix,lang)+msg.slice(prefix.length).replace(/ manifests…$/,uiText(' manifests…',lang));
    return msg;
  }
  function localizeStatic(root,lang){
    const walker=root.ownerDocument.createTreeWalker(root,4);
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      if(node.parentElement?.closest('style,script,pre'))continue;
      const value=node.nodeValue.trim(),translated=uiText(value,lang);
      if(value!==translated)node.nodeValue=node.nodeValue.replace(value,translated);
    }
    for(const el of root.querySelectorAll('[aria-label]'))el.setAttribute('aria-label',uiText(el.getAttribute('aria-label'),lang));
  }
  let uiPreference=null;

  // Diagnostic output is an allowlist, never a serialized FE3 response or plan.
  function diagnosticPlan(plan){
    const entries=[plan.main,...plan.dependencies];
    const packages=entries.map(({file,manifest,allowHttp})=>{
      need(validFullName(file.identifier)&&Number.isSafeInteger(file.size)&&file.size>0,'Invalid diagnostic package');
      return {identity:file.identifier,version:manifest.version,architecture:manifest.architecture,updateDate:fe3Date(file.updateDate),bytes:file.size,transport:allowHttp&&originalHttpCdn(file.httpUrl)?'original-http':'https'};
    });
    return {status:'manifest-plan-unverified',targetArchitecture:plan.targetArch,packages,totalBytes:packages.reduce((sum,x)=>sum+x.bytes,0),warningCount:plan.warnings?.length||0,offlineStatus:'unverified'};
  }
  function diagnosticDiscovery(id,target,results){
    const count=(result,field)=>result.status==='fulfilled'&&Array.isArray(result.value[field])?result.value[field].length:0;
    const resolved=results[2],files=resolved.status==='fulfilled'?resolved.value.files:[];
    return {productId:id,market:target.market,targetArchitecture:target.arch,windows:target.os,
      catalog:{status:results[0].status,categories:count(results[0],'categories')},
      originalInstallers:{status:results[1].status,count:results[1].status==='fulfilled'&&Array.isArray(results[1].value)?results[1].value.length:0},
      fe3:{status:resolved.status,candidates:files.length,withUrl:files.filter(x=>x.url).length,withSha256:files.filter(x=>/^[a-f0-9]{64}$/.test(x.sha256||'')).length,warningCount:count(resolved,'warnings')},offlineStatus:'unverified'};
  }
  function diagnosticFailure(value){
    const msg=String(value||'');
    // Extract only numeric status and known failure classes; no raw error text.
    const codes=[...new Set(Array.from(msg.matchAll(/\bstatus (401|403|404|408|410|429|500|502|503|504)\b/g),m=>Number(m[1])))];
    const errorClass=/Download cancelled/.test(msg)?'cancelled':/Mixed FE3 update dates/.test(msg)?'mixed-dates':/status 403/.test(msg)?'range-403':/status 408|Range timeout/.test(msg)?'transport-timeout':/Missing, conflicting, or cyclic/.test(msg)?'dependency-plan':'inspection-or-validation';
    return {errorClass,statusCodes:codes,renewalAttempted:/renewal attempted/.test(msg),renewalFailed:/exact-revision renewal failed/.test(msg)};
  }
  // Short explanations for every unavoidable technical word, opened from a
  // small "?" button next to it. Plain text only.
  const GLOSSARY={
    exe:[['קובץ התקנה (EXE)','קובץ אחד שמכיל את האפליקציה ואת כל מה שהיא צריכה. מעבירים אותו למחשב אחר, לוחצים פעמיים, והאפליקציה מותקנת.'],['Installer file (EXE)','One file containing the app and what it needs. Copy it to another PC and double-click to install.']],
    offline:[['התקנה בלי אינטרנט','ההתקנה עצמה נעשית מהקובץ, בלי חיבור. בחלק מהאפליקציות Windows מבקש אינטרנט לרגע קצר בפתיחה הראשונה, כדי לבדוק רישיון חינמי.'],['Installing without internet','Installation uses only the file. For some apps Windows needs internet briefly at first launch, to check a free license.']],
    arch:[['סוג המעבד','ברוב המחשבים הסוג הוא x64. המחשבים החדשים עם מעבד Snapdragon הם arm64, ומחשבים ישנים מאוד הם x86. אפשר לבדוק בהגדרות Windows, תחת מערכת ואז אודות.'],['Processor type','Most PCs are x64. New Snapdragon PCs are arm64 and very old ones are x86. See Windows Settings, System, About.']],
    windows:[['גרסת Windows','הגרסה של המחשב שבו תתקינו, לא בהכרח של המחשב הזה. אפשר לבדוק: מקש Windows יחד עם R, ואז להקליד winver.'],['Windows version','The version on the PC you will install on, not necessarily this one. Press Windows+R and type winver to check.']],
    market:[['ארץ החנות','מיקרוסופט מציגה אפליקציות שונות בארצות שונות. אם אפליקציה לא נמצאת, אפשר לנסות ארצות הברית.'],['Store country','Microsoft offers different apps in different countries. If an app is missing, try United States.']],
    parts:[['רכיבי עזר','חלקים משותפים של מיקרוסופט שהאפליקציה נשענת עליהם. הכלי מוצא אותם לבד ומכניס אותם לאותו קובץ.'],['Support components','Shared Microsoft parts the app relies on. They are found automatically and included in the same file.']],
    version:[['גרסת האפליקציה','לפי התאריך שליד הגרסה אפשר לדעת איזו חדשה יותר. אם הגרסה החדשה אינה מתאימה למחשב, אפשר לבחור קודמת.'],['App version','The date next to each version shows which is newer. If the newest does not suit your PC, choose an earlier one.']],
    http:[['חיבור רגיל (HTTP)','דרך הורדה ישנה שאינה מוצפנת. מי שנמצא ברשת יכול לראות מה הורדתם, אבל לא להחליף את הקובץ בלי שנדע: הכלי בודק את טביעת האצבע שלו ודוחה כל שינוי.'],['Plain connection (HTTP)','An older, unencrypted route. Someone on the network could see what you download but cannot swap the file unnoticed: its fingerprint is checked and any change is rejected.']],
    sha:[['טביעת אצבע דיגיטלית (SHA-256)','מספר ארוך שמחושב מתוך הקובץ. אם אפילו אות אחת בקובץ משתנה, המספר משתנה. כך יודעים שהקובץ הגיע שלם.'],['Digital fingerprint (SHA-256)','A long number calculated from the file. If even one byte changes, so does the number. This shows the file arrived intact.']],
    unsigned:[['למה Windows מזהיר?','קובץ ההתקנה נוצר עכשיו במחשב שלכם, ולכן אין עליו חתימה של יצרן מוכר ו-Windows עשוי להציג אזהרה. האפליקציה שבתוכו חתומה, ו-Windows בודק את החתימה בזמן ההתקנה.'],['Why does Windows warn?','The installer was just created on your PC, so it has no known publisher signature and Windows may warn. The app inside is signed, and Windows checks that signature during installation.']],
    winget:[['מתקין של המפתח (Winget)','Winget הוא מאגר רשמי של מיקרוסופט עם קישורים למתקינים מאתרי המפתחים. לפעמים יש שם גרסה שאינה תלויה בחנות.'],['Developer installer (Winget)','Winget is Microsoft\'s official list of installers from developers\' own sites. Some apps have a version there that does not depend on the Store.']],
    stream:[['הורדה רציפה','דרך ניסיונית שעשויה להיות מהירה יותר. אם היא לא עובדת, הכלי חוזר לבד לשיטה הרגילה.'],['Continuous download','An experimental route that may be faster. If it fails, the normal method is used automatically.']],
    filter:[['סינון אינטרנט','שירות שבודק ומסנן את הגלישה, כמו נטפרי, אתרוג או רימון. אם השירות אינו מכיר את כתובות ההורדה של מיקרוסופט, ההורדה נעצרת.'],['Internet filtering','A service that checks and filters browsing. If it does not know Microsoft\'s download addresses, the download stops.']],
    report:[['דוח אבחון','טקסט קצר שעוזר להבין תקלה. הוא אינו מכיל סיסמאות, קישורים אישיים או פרטים עליכם.'],['Diagnostic report','A short text that helps explain a fault. It contains no passwords, personal links or details about you.']]
  };
  function glossaryEntry(term,lang='he'){return GLOSSARY[term]?.[lang==='en'?1:0]||null;}
  function tipButton(term,lang){
    const entry=glossaryEntry(term,lang);need(entry,'Unknown glossary term');
    return '<button type="button" class="tip" data-tip="'+term+'" aria-label="'+(lang==='en'?'What is this: ':'מה זה: ')+entry[0].replace(/"/g,'&quot;')+'" aria-expanded="false">?</button>';
  }
  const ID='ms-offline-poc';
  let current=null;
  if(typeof module!=='undefined'&&module.exports){module.exports={productId,endpoints,packageType,parseCatalog,parseManifest,cookieEnvelope,catalogCategories,syncEnvelope,infoEnvelope,digestKey,parseSync,parseLocations,matchLocations,rangeReply,zipDirectory,manifestEntry,inspectPackage,parseAppManifest,parseBundleManifest,compareVersion,solveDependencies,Sha256,ZipWriter,publisherId,packagePlan,buildArchive,httpsCdnCandidate,fileSha256,getJSON,resolveFE3,rangeSource,readCookie,parseXML,requestText,edgeCategories,discoverCatalog,FE3_SECURED,soapFaultCode,originalHttpCdn,payloadUrl,RangeReplay,recordedSource,planCandidates,downloadChunks,rankMainCandidates,rankingDatePolicy,knownProductFamily,autoPlan,rangeBytes,mainChoices,rangeNetworkDetail,probePayload,savePicker,catalogFamilies,selectProductBinding,matchesFamily,targetProfile,deviceAttributes,transientRangeError,readWithRetry,classifyOffers,urlExpired,renewable,renewedPayload,renewPayload,renewalError,streamHeaders,openRangeStream,coalescedStream,transientStreamError,transientNetworkDetail,usableCookie,nativeStub,stubAvailable,verifyStubMachine,lazyDependencyPlan,cancellableWait,cookieFault,withFreshCookieRetry,innerPackageSource,choosePayloadTransport,inspectManifestWithRecovery,eligibleHttpFallback,unsupportedDependencyMessage,archiveManifest,fe3Date,safeInspectReason,encryptedVisibility,renderEncryptedNotice,renderOfflineNotice,officialCompatibility,marketLanguages,safeDisplayName,catalogTitle,namedPlan,installerFileName,resourceQualifiers,resourceInventory,architectureHint,detectTargetArchitecture,parseWingetYaml,wingetMatch,wingetInstallerRows,wingetCandidateIds,wingetEndpoint,lookupWinget,wingetHashCommand,catalogPublisher,uiText,uiLanguage,uiDiagnostic,diagnosticPlan,diagnosticDiscovery,diagnosticFailure,classifyNetwork,explainFailure,filterRequestText,netReset,netFailed,netWorked,netSummary,isWebPage,glossaryEntry,GLOSSARY,refresh};return;}
  function refresh(url=location.href){
    const id=productId(url);
    const lang=uiLanguage(document.defaultView?.navigator?.language,uiPreference||wingetStorage.get('ui-language-v1'));
    const t=value=>uiText(value,lang);
    if(typeof globalThis.StorePackLocalizeShell==='function')globalThis.StorePackLocalizeShell(lang,t,chosen=>{
      if(id||!['he','en'].includes(chosen))return;
      uiPreference=chosen;wingetStorage.set('ui-language-v1',chosen);refresh(url);
    });
    let host=document.getElementById(ID);
    if(!id){host?.remove();current=null;return;}
    if(host&&current===id)return;
    host?.remove();current=id;
    host=document.createElement('div');host.id=ID;
    host.style.cssText='position:fixed!important;bottom:24px!important;left:24px!important;z-index:2147483647!important;display:block!important';

    host.dir=lang==='he'?'rtl':'ltr';host.lang=lang;
    const L=(he,en)=>lang==='en'?en:he,tip=term=>tipButton(term,lang);
    const shadow=host.attachShadow({mode:'open'});
    shadow.innerHTML=`<style>
      :host{font:15px/1.55 "Segoe UI",Arial,sans-serif;color:#1d2b3a}
      :host([dir="rtl"]){direction:rtl}
      :host([dir="ltr"]){direction:ltr}
      *{box-sizing:border-box}
      button,select,input{font:inherit;border-radius:10px;border:1px solid #c3d0dd;padding:10px 12px}
      button{background:#0f6cbd;color:#fff;cursor:pointer;border-color:#0f6cbd;font-weight:600}
      button:hover:not(:disabled){background:#115ea3}
      button:disabled{opacity:.5;cursor:default}
      button.secondary{background:#fff;color:#0f548c;border-color:#b9cbdc}
      button.secondary:hover:not(:disabled){background:#eef5fb}
      button.link{background:none;border:0;padding:4px 0;color:#0f548c;text-decoration:underline;font-weight:400}
      button.link:hover:not(:disabled){background:none;color:#0a3d66}
      button.tip{inline-size:20px;block-size:20px;min-width:20px;padding:0;border-radius:50%;font-size:12px;line-height:18px;background:#e8f1fa;color:#0f548c;border-color:#b9d3ea;vertical-align:middle;margin-inline-start:4px;position:relative}
      button.tip::after{content:"";position:absolute;inset:-7px}
      button.tip:hover:not(:disabled),button.tip[aria-expanded="true"]{background:#0f6cbd;color:#fff}
      #bubble{position:fixed;z-index:5;width:min(290px,calc(100vw - 24px));background:#1d2b3a;color:#fff;border-radius:12px;padding:12px 14px;box-shadow:0 8px 26px #0005;font-size:13.5px;line-height:1.5}
      #bubble strong{display:block;margin-bottom:3px;font-size:14px}
      #toggle{display:block;margin-block-end:12px;box-shadow:0 4px 16px #17365340;padding:13px 20px;border-radius:999px}
      section{width:min(440px,calc(100vw - 48px));max-height:78vh;overflow:auto;background:#fff;border:1px solid #d5e0ea;padding:20px;border-radius:18px;box-shadow:0 14px 46px #17365338}
      section[hidden],[hidden]{display:none!important}
      header{display:flex;align-items:center;justify-content:space-between;gap:8px}
      h2{font-size:21px;line-height:1.3;margin:0}h3{font-size:16px;margin:0}p{margin:8px 0}
      small,.soft{color:#506477;font-size:13px}
      .top{display:flex;align-items:center;gap:4px;flex:none}#uiLanguage{padding:4px 6px;font-size:13px;background:#fff;color:#1d2b3a}
      #close{padding:2px 10px;font-size:22px;line-height:1.2;background:transparent;color:#506477;border:0}
      .step{border:1px solid #dde6ee;border-radius:14px;margin-top:14px;padding:14px}
      .stepTitle{display:flex;align-items:center;gap:8px;margin:0 0 8px;font-weight:600;font-size:16px}
      .num{border-radius:50%;background:#e8f1fa;color:#0f548c;width:27px;height:27px;display:inline-grid;place-items:center;flex:none}
      .wide{width:100%}
      .big{padding:13px;font-size:16px}
      .actions{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 0}
      .actions button{flex:1 1 auto}
      label.field{display:block;margin:12px 0}label.field select,label.field input{display:block;width:100%;margin-top:5px;background:#fff;color:#1d2b3a}
      label.check{display:flex;gap:8px;align-items:flex-start;margin:12px 0}label.check input{margin-top:5px}
      .warning{background:#fff7e0;border:1px solid #ecd28f;border-radius:12px;padding:12px;color:#5c4407}
      .info{background:#f1f6fb;border-radius:12px;padding:10px 12px;color:#33495e;font-size:13.5px}
      .positive{color:#176344;font-weight:600;font-size:13px}
      .good{background:#eaf7f0;border:1px solid #b5dfc8;border-radius:12px;padding:12px;color:#12492f}
      .summary{overflow-wrap:anywhere}
      .box{padding:12px;background:#f6f9fc;border:1px solid #dde6ee;border-radius:12px;overflow-wrap:anywhere;margin-top:10px}
      .status{overflow-wrap:anywhere}.status:empty,#downloadStatus:empty{display:none}
      .working::before{content:"";display:inline-block;width:14px;height:14px;border:2px solid #b9d3ea;border-top-color:#0f6cbd;border-radius:50%;margin-inline-end:8px;vertical-align:-2px;animation:turn 1s linear infinite}
      @keyframes turn{to{transform:rotate(360deg)}}
      @media (prefers-reduced-motion:reduce){.working::before{animation:none}}
      #problem{background:#fff6f4;border:1px solid #efc3ba;border-radius:14px;padding:14px;margin-top:14px;color:#4d1f16}
      #problem h3{color:#8a2413}#problem ol,#nextSteps ol{margin:8px 0;padding-inline-start:22px}#problem li,#nextSteps li{margin:5px 0}
      #problemHosts{direction:ltr;text-align:left;font:12.5px/1.6 Consolas,monospace;background:#fff;border-radius:8px;padding:8px 10px;margin:8px 0}
      details{margin-top:14px}
      summary{cursor:pointer;color:#0f548c;font-weight:600}
      pre{direction:ltr;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere;font:12px Consolas,monospace;max-height:180px;overflow:auto;margin:8px 0}pre:empty{display:none}
      progress{width:100%;height:14px;accent-color:#0f6cbd}
      #progressText{color:#506477;font-size:13.5px}
      a{color:#0f548c;overflow-wrap:anywhere}
      button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #62a8e5;outline-offset:2px}
    </style>
    <button id="toggle">${L('הכנת קובץ להתקנה בלי אינטרנט','Prepare an offline installer')}</button>
    <section hidden aria-labelledby="panelTitle">
      <header><h2 id="panelTitle">${L('התקנה בלי אינטרנט','Install without internet')}</h2><span class="top"><select id="uiLanguage" aria-label="שפה / Language"><option value="he">עברית</option><option value="en">English</option></select><button id="close" aria-label="סגור">×</button></span></header><small id="languageNote" role="status"></small>
      <p>${L('הופכים את האפליקציה לקובץ אחד, מעבירים אותו למחשב אחר ומתקינים שם.','Turn this app into one file, move it to another PC and install it there.')}${tip('offline')}</p>
      <p id="targetSummary" class="info" role="status">${L('מזהה את סוג המחשב…','Detecting the PC type…')}</p>
      <div class="step"><div class="stepTitle"><span class="num">1</span> ${L('בדיקת האפליקציה','Check the app')}</div>
        <button id="check" class="wide big" disabled>${L('התחלה','Start')}</button>
        <p id="catalogStatus" class="status" role="status"></p>
        <p id="encryptedNotice" class="warning" hidden></p>
      </div>
      <div id="problem" role="alert" hidden>
        <h3><span id="problemTitle"></span><span id="filterTip" hidden>${tip('filter')}</span></h3><p id="problemText"></p><ol id="problemSteps"></ol>
        <div id="problemHostsBox" hidden><small>${L('הכתובות שלא הגיבו כראוי:','Addresses that did not respond properly:')}</small><div id="problemHosts"></div></div>
        <div class="actions"><button id="problemAction" hidden></button><button id="retry">${L('ניסיון חוזר','Try again')}</button><button id="copyFilter" class="secondary" hidden>${L('העתקת בקשה לספק הסינון','Copy request for the filtering provider')}</button></div>
        <small id="problemNote" role="status"></small>
        <details><summary>${L('פרטים טכניים','Technical details')}</summary><pre id="problemRaw"></pre><button id="copyReport" class="secondary">${L('העתקת דוח לתמיכה','Copy report for support')}</button>${tip('report')}</details>
      </div>
      <div id="planPanel" hidden>
        <div class="step"><div class="stepTitle"><span class="num">2</span> ${L('התאמה למחשב','Match to the PC')}</div>
          <p id="planSummary" class="summary" role="status"></p>
          <button id="auto" class="wide" hidden>${L('מצא לי את הגרסה המתאימה','Find the right version for me')}</button>
          <button id="changeVersion" type="button" class="link">${L('בחירת גרסה אחרת','Pick another version')}</button>
          <div id="manualBox" hidden>
            <label class="field">${L('גרסת האפליקציה','App version')}${tip('version')} <select id="mainCandidate"></select></label><small id="rankingNote" role="status"></small>
            <div class="actions"><button id="plan" class="secondary">${L('שימוש בגרסה הזו','Use this version')}</button></div>
          </div>
        </div>
        <div class="step"><div class="stepTitle"><span class="num">3</span> ${L('שמירת הקובץ','Save the file')}${tip('exe')}</div>
          <p id="storeLicenseInfo" class="info" role="status" hidden></p>
          <div class="actions"><button id="save" class="big" disabled>${L('שמירה במחשב','Save to this PC')}</button><button id="cancel" class="secondary" disabled>ביטול</button></div>
          <div id="progressPanel" hidden><p><progress id="downloadProgress" max="100" value="0" aria-label="${L('התקדמות ההורדה','Download progress')}"></progress></p><div id="progressText"></div></div>
          <p id="downloadStatus" class="status" role="status"></p>
          <div id="nextSteps" class="good" hidden><h3>${L('הקובץ מוכן. מה עכשיו?','Your file is ready. What next?')}</h3><ol>
            <li>${L('העתיקו את הקובץ לדיסק און קי או לכונן אחר והעבירו אותו למחשב שבו תתקינו.','Copy the file to a USB drive and take it to the PC you want to install on.')}</li>
            <li>${L('לחצו עליו פעמיים ובחרו "התקנה".','Double-click it and choose "Install".')}</li>
            <li>${L('אם Windows מציג אזהרה כחולה, ודאו שזה הקובץ ששמרתם כאן. רק אז בחרו "מידע נוסף" ו"הפעל בכל זאת".','If Windows shows a blue warning, make sure this is the file you saved here. Only then choose "More info" and "Run anyway".')}${tip('unsigned')}</li>
            <li>${L('אם האפליקציה לא נפתחת בפעם הראשונה, חברו את המחשב לאינטרנט לרגע ופתחו אותה שוב.','If the app does not open the first time, connect the PC to the internet briefly and open it again.')}${tip('offline')}</li>
          </ol></div>
        </div>
      </div>
      <details id="otherOptions" hidden><summary>${L('דרכים נוספות להשיג את האפליקציה','Other ways to get this app')}</summary>
        <div id="officialPanel" class="box" hidden><strong>${L('מתקינים של המפתח שמופיעים בחנות','Developer installers listed in the Store')}</strong><p id="win32LicenseInfo" class="positive" hidden></p><p id="win32Recommendation" class="info" role="status" hidden></p><div id="officialLinks"></div></div>
        <div id="wingetPanel" class="box" hidden><button id="wingetSearch" class="secondary">${L('חיפוש מתקין באתר המפתח','Look for the developer\'s own installer')}</button>${tip('winget')}<details><summary>מזהה Winget ידני (לא חובה)</summary><input id="wingetId" class="wide" dir="ltr" maxlength="120" placeholder="Publisher.Package" aria-label="Winget PackageIdentifier"><small>החיפוש מוגבל לנתיבים מדויקים במאגר הרשמי; גם מזהה ידני מחייב התאמה למטא־דאטה של החנות.</small></details><p id="wingetStatus" class="status" role="status"></p><div id="wingetResults"></div></div>
      </details>
      <details id="settings"><summary>${L('הגדרות מתקדמות','Advanced settings')}</summary>
        <p class="soft">${L('לרוב אין צורך לשנות כאן דבר. שנו רק אם הקובץ מיועד למחשב אחר.','You rarely need these. Change them only if the file is for a different PC.')}</p>
        <label class="field">${L('גרסת Windows במחשב שבו תתקינו','Windows on the PC you will install on')}${tip('windows')} <select id="osPreset"><option value="10.0.26100.0">${L('Windows 11 24H2 ומעלה','Windows 11 24H2 or later')}</option><option value="10.0.22631.0">Windows 11 23H2</option><option value="10.0.22621.0">Windows 11 22H2</option><option value="10.0.19045.0">Windows 10 22H2</option><option value="custom">גרסה מותאמת אישית</option></select><input id="os" dir="ltr" value="10.0.26100.0" aria-label="מספר גרסת Windows" hidden></label>
        <label class="field">${L('סוג המעבד','Processor type')}${tip('arch')} <select id="arch"><option value="x64">${L('x64 – רוב המחשבים','x64 – most PCs')}</option><option value="arm64">${L('arm64 – מחשבי Snapdragon','arm64 – Snapdragon PCs')}</option><option value="x86">${L('x86 – מחשבים ישנים','x86 – older PCs')}</option></select></label>
        <label class="field">${L('ארץ החנות','Store country')}${tip('market')} <select id="market"><option value="US">ארצות הברית (US)</option><option value="IL">ישראל (IL)</option><option value="GB">בריטניה (GB)</option><option value="CA">קנדה (CA)</option><option value="AU">אוסטרליה (AU)</option><option value="DE">גרמניה (DE)</option><option value="FR">צרפת (FR)</option></select></label>
        <label class="check"><input type="checkbox" id="allowHttp"><span>${L('לאפשר גם הורדה בחיבור רגיל (HTTP) ממיקרוסופט','Also allow plain (HTTP) downloads from Microsoft')}${tip('http')}</span></label>
        <label class="check"><input type="checkbox" id="useStream"><span>${L('הורדה רציפה (ניסיוני)','Continuous download (experimental)')}${tip('stream')}</span></label>
        <details id="advanced"><summary>${L('מידע טכני לתמיכה','Technical information for support')}</summary>
          <div class="actions"><button id="probe" class="secondary">בדיקת חיבור</button><button id="copyDiagnostic" class="secondary">העתק דוח אבחון</button></div><small id="copyDiagnosticStatus" role="status"></small>
          <p id="encryptedDetails" class="status" hidden></p><div id="transportStatus" class="status" dir="ltr"></div>
          <pre id="probeResult"></pre><pre id="planResult"></pre><pre id="catalogRaw"></pre><div id="links"></div>
        </details>
      </details>
      <p class="soft"><span id="toolVersion">StorePack Offline · 0.5.49 · Windows</span><br>${L('פרויקט עצמאי, ללא קשר רשמי למיקרוסופט.','Independent project, not affiliated with Microsoft.')}</p>
      <div id="bubble" role="tooltip" hidden><strong></strong><span></span></div>
    </section>`;
    localizeStatic(shadow,lang);
    const bubble=shadow.querySelector('#bubble');let openTip=null;
    const hideTip=()=>{if(!openTip)return;openTip.setAttribute('aria-expanded','false');openTip.removeAttribute('aria-describedby');openTip=null;bubble.hidden=true;};
    const showTip=button=>{
      hideTip();const entry=glossaryEntry(button.dataset.tip,lang);if(!entry)return;
      bubble.querySelector('strong').textContent=entry[0];bubble.querySelector('span').textContent=entry[1];
      bubble.hidden=false;openTip=button;button.setAttribute('aria-expanded','true');button.setAttribute('aria-describedby','bubble');
      const at=button.getBoundingClientRect(),size=bubble.getBoundingClientRect(),view=document.documentElement;
      const above=at.top-size.height-8;
      bubble.style.left=Math.max(12,Math.min(view.clientWidth-size.width-12,at.left+at.width/2-size.width/2))+'px';
      bubble.style.top=(above>=8?above:at.bottom+8)+'px';
    };
    // Click works for touch, mouse and keyboard; a tip inside a label must not
    // toggle the control that the label belongs to.
    shadow.addEventListener('click',e=>{
      const button=e.target.closest?.('.tip');
      if(!button){hideTip();return;}
      e.preventDefault();if(openTip===button)hideTip();else showTip(button);
    });
    shadow.addEventListener('keydown',e=>{if(e.key==='Escape'&&openTip){e.stopPropagation();const b=openTip;hideTip();b.focus();}});
    shadow.addEventListener('scroll',hideTip,true);
    const languageSelect=shadow.querySelector('#uiLanguage');languageSelect.value=lang;
    const section=shadow.querySelector('section'),check=shadow.querySelector('#check'),out=shadow.querySelector('#catalogRaw'),links=shadow.querySelector('#links');
    shadow.querySelector('#toggle').onclick=()=>{section.hidden=!section.hidden;};
    shadow.querySelector('#close').onclick=()=>{hideTip();section.hidden=true;};
    const otherOptions=shadow.querySelector('#otherOptions');
    const officialPanel=shadow.querySelector('#officialPanel'),officialLinks=shadow.querySelector('#officialLinks'),encryptedNotice=shadow.querySelector('#encryptedNotice');
    const encryptedDetails=shadow.querySelector('#encryptedDetails');
    const storeLicenseInfo=shadow.querySelector('#storeLicenseInfo'),win32LicenseInfo=shadow.querySelector('#win32LicenseInfo'),win32Recommendation=shadow.querySelector('#win32Recommendation');
    const wingetPanel=shadow.querySelector('#wingetPanel'),wingetSearch=shadow.querySelector('#wingetSearch'),wingetStatus=shadow.querySelector('#wingetStatus'),wingetResults=shadow.querySelector('#wingetResults'),wingetInput=shadow.querySelector('#wingetId');
    let wingetTarget=null,wingetGeneration=0;
    const clearOffers=()=>{wingetTarget=null;wingetGeneration++;otherOptions.hidden=true;otherOptions.open=false;wingetPanel.hidden=true;wingetSearch.disabled=false;wingetStatus.textContent='';wingetResults.replaceChildren();wingetInput.value='';renderOfflineNotice({compatible:0,official:[]},storeLicenseInfo,win32LicenseInfo,win32Recommendation);officialPanel.hidden=true;officialLinks.replaceChildren();encryptedNotice.hidden=true;encryptedNotice.textContent='';encryptedDetails.hidden=true;encryptedDetails.textContent='';};
    const catalogStatus=shadow.querySelector('#catalogStatus'),planSummary=shadow.querySelector('#planSummary'),advanced=shadow.querySelector('#advanced');
    const planPanel=shadow.querySelector('#planPanel'),planSelect=shadow.querySelector('#mainCandidate'),planButton=shadow.querySelector('#plan'),planResult=shadow.querySelector('#planResult');
    const save=shadow.querySelector('#save'),cancel=shadow.querySelector('#cancel'),downloadStatus=shadow.querySelector('#downloadStatus');
    const progressPanel=shadow.querySelector('#progressPanel'),progressBar=shadow.querySelector('#downloadProgress'),progressText=shadow.querySelector('#progressText'),transportStatus=shadow.querySelector('#transportStatus');
    wingetInput.addEventListener('input',()=>{wingetGeneration++;wingetResults.replaceChildren();wingetStatus.textContent='';wingetSearch.disabled=false;});
    wingetSearch.onclick=async()=>{
      if(!wingetTarget||wingetSearch.disabled)return;
      const target=wingetTarget,attempt=++wingetGeneration,manual=wingetInput.value.trim();
      wingetSearch.disabled=true;wingetResults.replaceChildren();wingetStatus.textContent=t('מחפש במאגר Winget…');
      try{
        const result=await lookupWinget(target,manual);
        if(attempt!==wingetGeneration||!host.isConnected)return;
        wingetStatus.textContent=(result.cached?t('מהמטמון · '):'')+(result.rows.length?t('נמצאה התאמה לפי מזהים מדויקים.'):t('לא נמצאה חלופה חד-משמעית בחיפוש המוגבל. ניתן לנסות מזהה Winget מדויק.'));
        for(const item of result.rows){
          const card=document.createElement('div'),heading=document.createElement('strong'),meta=document.createElement('p'),note=document.createElement('small'),a=document.createElement('a'),hash=document.createElement('pre');
          heading.textContent=item.signatureUnknown?t('גרסת מפתח אפשרית (Winget) — סוג החתימה והרישוי לא אומתו'):t('גרסת מפתח לפי Winget — מתקין Win32, ללא תלות ברישוי Microsoft Store (ClipSVC) בשלב ההתקנה');
          meta.textContent=item.id+' · '+item.version+' · '+item.arch+' · '+item.type+' · '+item.scope;
          note.textContent=item.signatureUnknown?t('MSIX/Appx: יש לבדוק חתימה ורישוי ב-Windows; אין הבטחת אופליין.'):t('גם מתקיני MSI/Inno/Nullsoft עשויים להוריד רכיבים. EXE/Burn עשוי להיות Web Bootstrapper. רישוי האפליקציה עצמה לא אומת.');
          a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=t('קישור HTTPS למתקין לפי המניפסט');
          hash.textContent=item.sha256;
          const copy=(label,value)=>{const b=document.createElement('button');b.className='secondary';b.textContent=label;b.onclick=async()=>{try{await document.defaultView.navigator.clipboard.writeText(value);b.textContent=t('הועתק');}catch{b.textContent=t('העתקה נכשלה');}};return b;};
          const source=document.createElement('small');source.textContent=t('מניפסט Winget · commit ')+item.revision.slice(0,12)+t(' · התאמה: ')+({3:'PFN',2:'ProductId',1:'Publisher + PackageName'})[item.match];
          const info=document.createElement('p');info.textContent=t('SHA-256 מתוך מניפסט המאגר, לא אומת מול הקובץ שהורד. בדוק חתימת יצרן לפני הפעלה.');
          card.className='summary';card.append(heading,meta,note,document.createElement('br'),a,document.createElement('br'),source,info,hash,copy(t('העתק SHA-256'),item.sha256),copy(t('העתק פקודת PowerShell'),wingetHashCommand(item.sha256)));
          wingetResults.append(card);
        }
      }catch(e){if(attempt===wingetGeneration&&host.isConnected)wingetStatus.textContent=/rate limit|local request limit/.test(e.message)?t('מכסת GitHub מוגבלת כעת. אפשר לנסות מאוחר יותר; הורדת Store אינה מושפעת.'):t('חיפוש Winget אינו זמין או שהמניפסט אינו נתמך. הורדת Store אינה מושפעת.');}
      finally{if(attempt===wingetGeneration)wingetSearch.disabled=false;}
    };
    const auto=shadow.querySelector('#auto');let family=null,productTitle='';
    let autoReady=false,candidates=[],ready=null,cancelled=false,busy=false,revision=0,planning=false;
    languageSelect.onchange=()=>{
      if(busy||wingetActive){languageSelect.value=lang;shadow.querySelector('#languageNote').textContent=t('הורדה פעילה; לא ניתן להחליף שפה כעת.');return;}
      const chosen=languageSelect.value;if(chosen!=='he'&&chosen!=='en')return;
      const open=!section.hidden,market=shadow.querySelector('#market').value,os=shadow.querySelector('#os').value,arch=shadow.querySelector('#arch').value,manual=manualTargetArch;
      uiPreference=chosen;wingetStorage.set('ui-language-v1',chosen);
      host.remove();current=null;refresh(url);
      const next=document.getElementById(ID)?.shadowRoot;if(!next)return;
      next.querySelector('section').hidden=!open;
      next.querySelector('#market').value=market;
      next.querySelector('#os').value=os;next.querySelector('#os').dispatchEvent(new Event('change'));
      if(manual){next.querySelector('#arch').value=arch;next.querySelector('#arch').dispatchEvent(new Event('change'));}
    };
    const invalidate=()=>{revision++;ready=null;reportPlan=null;reportFailure=null;reportProbe=null;save.disabled=true;working(planSummary,L('לחצו כדי שנמצא את הגרסה המתאימה.','Let us find the right version.'),false);working(downloadStatus,'');progressPanel.hidden=true;nextSteps.hidden=true;hideProblem();auto.hidden=!autoReady;};
    const showReady=(plan)=>{
      const manifest=plan?.main?.manifest,count=ready.length-1,megabytes=ready.reduce((a,x)=>a+x.size,0)/1048576;
      const size=megabytes>=1024?(megabytes/1024).toFixed(1)+' GB':Math.max(1,Math.round(megabytes))+' MB';
      working(planSummary,'✓ '+L('נמצאה גרסה מתאימה','A suitable version was found')+(manifest?': '+manifest.version:'')+'. '+
        (count===0?L('לא נדרשים רכיבי עזר. ','No support components needed. '):count===1?L('יחד עם רכיב עזר אחד. ','With one support component. '):L('יחד עם '+count+' רכיבי עזר. ','With '+count+' support components. '))+
        L('גודל ההורדה: ','Download size: ')+size+'.',false);
      const tipHolder=document.createElement('span');tipHolder.innerHTML=tipButton('parts',lang);planSummary.append(tipHolder);
      const inv=plan?.resourceInventory;
      if(inv&&(inv.missing.length||inv.separate.length))planSummary.append(' '+L('ייתכן שחלק מהשפות לא ייכללו.','Some languages may not be included.'));
      auto.hidden=true;hideProblem();
    };
    let reportDiscovery=null,reportPlan=null,reportProbe=null,reportFailure=null;
    const copyDiagnostic=shadow.querySelector('#copyDiagnostic'),copyDiagnosticStatus=shadow.querySelector('#copyDiagnosticStatus');
    copyDiagnostic.title=t('העתק דוח אבחון');
    copyDiagnostic.onclick=async()=>{
      const value=reportText();
      try{await document.defaultView.navigator.clipboard.writeText(value);copyDiagnosticStatus.textContent=t('הועתק');}
      catch{planResult.textContent=value;copyDiagnosticStatus.textContent=t('העתקה נכשלה');}
    };
    const problem=shadow.querySelector('#problem'),retry=shadow.querySelector('#retry'),problemAction=shadow.querySelector('#problemAction'),copyFilter=shadow.querySelector('#copyFilter'),problemNote=shadow.querySelector('#problemNote');
    const manualBox=shadow.querySelector('#manualBox'),changeVersion=shadow.querySelector('#changeVersion'),nextSteps=shadow.querySelector('#nextSteps');
    let retryStep=null,approvedStep=null;
    const working=(el,text,active=true)=>{el.classList.toggle('working',active&&!!text);el.textContent=text||'';};
    const hideProblem=()=>{problem.hidden=true;retryStep=null;approvedStep=null;problemNote.textContent='';};
    const reportText=()=>JSON.stringify({version:shadow.querySelector('#toolVersion').textContent,productId:id,discovery:reportDiscovery,plan:reportPlan,probe:reportProbe,failure:reportFailure,network:netSummary()},null,2);
    const copyText=async(text,note)=>{
      try{await document.defaultView.navigator.clipboard.writeText(text);note.textContent=L('הועתק. אפשר להדביק בהודעה או במייל.','Copied. Paste it into a message or email.');}
      catch{shadow.querySelector('#problemRaw').textContent=text;problem.querySelector('details').open=true;note.textContent=L('ההעתקה נכשלה. הטקסט מופיע למטה להעתקה ידנית.','Copy failed. The text is shown below to copy by hand.');}
    };
    const showProblem=(message,again,approved=again)=>{
      const found=explainFailure(message,lang,{online:document.defaultView?.navigator?.onLine,httpAllowed:shadow.querySelector('#allowHttp').checked});
      const steps=shadow.querySelector('#problemSteps');
      shadow.querySelector('#problemTitle').textContent=found.title;
      shadow.querySelector('#problemText').textContent=found.text;
      steps.replaceChildren(...found.steps.map(x=>{const li=document.createElement('li');li.textContent=x;return li;}));steps.hidden=!found.steps.length;
      shadow.querySelector('#problemHosts').replaceChildren(...found.hosts.map(x=>{const row=document.createElement('div');row.textContent=x;return row;}));
      shadow.querySelector('#problemHostsBox').hidden=!found.hosts.length||!found.filter;
      shadow.querySelector('#problemRaw').textContent=String(message||'')+'\n\n'+JSON.stringify(netSummary(),null,2);
      shadow.querySelector('#filterTip').hidden=!found.filter&&found.kind!=='http';shadow.querySelector('#filterTip .tip').dataset.tip=found.kind==='http'?'http':'filter';
      problem.querySelector('details').open=false;problemNote.textContent='';
      retryStep=again;approvedStep=approved;retry.hidden=!found.retry||!again;retry.className=found.action?'secondary':'';
      problemAction.hidden=!found.action;problemAction.textContent=found.actionLabel||'';
      copyFilter.hidden=!found.filter;copyFilter.onclick=()=>copyText(filterRequestText(found,lang),problemNote);
      problem.dataset.kind=found.kind;problem.hidden=false;problem.scrollIntoView?.({block:'nearest'});
    };
    retry.onclick=async()=>{const again=retryStep;if(busy||!again)return;hideProblem();await again();};
    shadow.querySelector('#copyReport').onclick=()=>copyText(reportText(),problemNote);
    // Plain HTTP is enabled only by an explicit, informed click. The extension
    // build additionally asks the browser for its own permission here.
    problemAction.onclick=async()=>{
      const next=approvedStep,http=shadow.querySelector('#allowHttp');if(busy||!next)return;
      problemAction.disabled=true;
      try{
        if(!http.checked){http.checked=true;http.dispatchEvent(new Event('change'));}
        while(http.disabled&&host.isConnected)await new Promise(resolve=>setTimeout(resolve,100));
      }finally{problemAction.disabled=false;}
      if(!host.isConnected||busy)return;
      if(!http.checked){problem.hidden=false;approvedStep=next;problemNote.textContent=L('האישור לא ניתן, ולכן ההורדה לא המשיכה.','Approval was not given, so the download did not continue.');return;}
      hideProblem();await next();
    };
    const planNotice=msg=>{
      const text=String(msg||'');
      if(/^(?:Checking version|Inspecting) /.test(text))working(planSummary,L('בודק את הגרסה ומחפש רכיבי עזר…','Checking the version and finding support components…'));
      else working(planSummary,uiDiagnostic(text,lang),false);
    };
    const startButton=again=>{check.textContent=again?L('בדיקה מחדש','Check again'):L('התחלה','Start');check.className=again?'wide secondary':'wide big';};
    changeVersion.onclick=()=>{manualBox.hidden=!manualBox.hidden;};
    for(const el of [planSelect,shadow.querySelector('#arch'),shadow.querySelector('#os'),shadow.querySelector('#allowHttp')])el.addEventListener('change',invalidate);
    shadow.querySelector('#market').addEventListener('change',()=>{autoReady=false;startButton(false);invalidate();clearOffers();candidates=[];family=null;planPanel.hidden=true;working(catalogStatus,L('ארץ החנות השתנתה. לחצו על "התחלה".','Store country changed. Choose "Start".'),false);});
    function refreshChoices(){
      planSelect.replaceChildren();
      const indexes=mainChoices(candidates,family,shadow.querySelector('#arch').value);
      const policy=!family?'version-only':rankingDatePolicy(rankMainCandidates(candidates,family,shadow.querySelector('#arch').value));
      shadow.querySelector('#rankingNote').textContent=!indexes.length?'':policy==='chronological'||policy==='agreed'?L('הגרסה החדשה ביותר מופיעה ראשונה.','The newest version is listed first.'):L('לחלק מהגרסאות חסר תאריך, ולכן הסדר אינו בהכרח מהחדש לישן.','Some versions have no date, so the order is not necessarily newest first.');
      for(const index of indexes){
        const f=candidates[index],option=document.createElement('option');
        option.value=String(index);option.title=f.identifier||f.name;option.textContent=(family&&validFullName(f.identifier)?f.identifier.split('_')[1]:f.identifier||f.name)+' · '+(fe3Date(f.updateDate)?fe3Date(f.updateDate).slice(0,10):t('תאריך לא ידוע'));planSelect.append(option);
      }
      planPanel.hidden=!candidates.length;
      planButton.disabled=busy||!planSelect.options.length;
      autoReady=!!family&&!!planSelect.options.length&&policy!=='manual-mixed';auto.hidden=!autoReady;
      manualBox.hidden=autoReady;changeVersion.hidden=!autoReady;
      if(candidates.length&&!planSelect.options.length){planNotice(L('אין גרסה שמתאימה לסוג המעבד שנבחר. אפשר לשנות אותו בהגדרות המתקדמות.','No version matches the selected processor type. You can change it in Advanced settings.'));manualBox.hidden=true;}
      else if(!autoReady)planNotice(L('לא ברור איזו גרסה היא החדשה ביותר. בחרו מהרשימה את הגרסה עם התאריך המאוחר ביותר. אם היא לא מתאימה, נסו אחרת.','It is unclear which version is newest. Pick the one with the latest date from the list. If it does not suit your PC, try another.'));
    }
    const resetTarget=()=>{
      autoReady=false;startButton(false);invalidate();clearOffers();candidates=[];family=null;planSelect.replaceChildren();planPanel.hidden=true;
      if(catalogStatus.textContent)working(catalogStatus,L('ההגדרות השתנו. לחצו שוב על "התחלה".','Settings changed. Choose "Start" again.'),false);
    };
    const archSelect=shadow.querySelector('#arch'),targetSummary=shadow.querySelector('#targetSummary');
    let archManual=false;
    // Only developer builds may contain a single engine. Disable unavailable
    // targets in those builds, but keep raw source usable for diagnostics.
    if(EMBEDDED_STUB)for(const option of archSelect.options)option.disabled=!stubAvailable(option.value);
    const available=arch=>!EMBEDDED_STUB||stubAvailable(arch);
    const showTarget=(arch,source)=>{
      const hint=source==='manual'?t('בחירה ידנית'):source==='hints'?t('זוהה אוטומטית'):source==='estimated'?t('זיהוי משוער'):t('ברירת מחדל — נא לוודא התאמה');
      const names={x64:L('מחשב רגיל','standard PC'),arm64:L('מחשב Snapdragon','Snapdragon PC'),x86:L('מחשב ישן','older PC')};
      const picked=osPreset.value==='custom'?'Windows '+osInput.value:osPreset.selectedOptions[0].textContent;
      targetSummary.textContent=L('הקובץ יתאים ל: ','The file will suit: ')+picked+', '+names[arch]+' ('+arch.toUpperCase()+'). ';
      targetSummary.title=hint;
      const change=document.createElement('button');change.type='button';change.className='link';change.textContent=L('מיועד למחשב אחר? שינוי','For a different PC? Change');
      change.onclick=()=>{const settings=shadow.querySelector('#settings');settings.open=true;settings.scrollIntoView({block:'nearest'});osPreset.focus();};
      targetSummary.append(change);
    };
    archSelect.addEventListener('change',()=>{
      archManual=true;manualTargetArch=archSelect.value;resetTarget();showTarget(archSelect.value,'manual');if(!busy)check.disabled=false;
    });
    const applyTarget=result=>{
      if(archManual||busy||!host.isConnected||current!==id)return;
      const selected=available(result.arch)?result.arch:[...archSelect.options].find(o=>!o.disabled)?.value;
      if(!selected){targetSummary.textContent=t('לא נמצא מנוע התקנה מתאים בבנייה זו.');return;}
      archSelect.value=selected;showTarget(selected,selected===result.arch?result.source:'default');check.disabled=false;
    };
    const osInput=shadow.querySelector('#os'),osPreset=shadow.querySelector('#osPreset');
    osPreset.addEventListener('change',()=>{if(osPreset.value!=='custom'){osInput.value=osPreset.value;osInput.dispatchEvent(new Event('change'));}else{osInput.hidden=false;osInput.focus();}});
    osInput.addEventListener('change',()=>{osPreset.value=[...osPreset.options].some(o=>o.value===osInput.value)?osInput.value:'custom';osInput.hidden=osPreset.value!=='custom';resetTarget();if(!check.disabled)showTarget(archSelect.value,archManual?'manual':'default');});
    const probeButton=shadow.querySelector('#probe'),probeResult=shadow.querySelector('#probeResult');
    probeButton.onclick=async()=>{
      if(busy||!planSelect.options.length)return;
      busy=true;probeButton.disabled=true;check.disabled=true;planButton.disabled=true;auto.disabled=true;
      probeResult.textContent=t('בודק 4 בתים מכל מסלול מורשה…');
      try{
        const selected=candidates[Number(planSelect.value)];
        const result=await probePayload(selected,shadow.querySelector('#allowHttp').checked);
        reportProbe=result;probeResult.textContent=JSON.stringify(result,null,2);
      }catch(e){reportFailure=diagnosticFailure(e.message);probeResult.textContent=JSON.stringify(reportFailure,null,2);}
      finally{busy=false;probeButton.disabled=false;check.disabled=false;planButton.disabled=!planSelect.options.length;auto.disabled=false;}
    };
    cancel.onclick=()=>{cancelled=true;cancel.disabled=true;working(downloadStatus,planning?L('מבטל את הבדיקה…','Cancelling the check…'):t('מבטל את ההורדה…'));};
    save.onclick=async()=>{
      if(!ready||busy)return;busy=true;
      const selected=ready,useStream=shadow.querySelector('#useStream').checked,targetArch=shadow.querySelector('#arch').value;
      const controls=[...shadow.querySelectorAll('select,input')];const previous=controls.map(el=>el.disabled);controls.forEach(el=>el.disabled=true);
      hideProblem();netLog.bad.clear();nextSteps.hidden=true;
      progressPanel.hidden=false;progressBar.value=0;progressText.textContent='';transportStatus.textContent='';
      const begun=performance.now();
      let stub,failure=null;
      save.disabled=true;check.disabled=true;planButton.disabled=true;auto.disabled=true;cancel.disabled=false;cancelled=false;
      let sink;
      const leave=e=>{e.preventDefault();e.returnValue='';};
      const pageWindow=typeof unsafeWindow!=='undefined'?unsafeWindow:document.defaultView;
      pageWindow.addEventListener('beforeunload',leave);
      const stopped=()=>cancelled||ready!==selected||!host.isConnected||productId(location.href)!==id;
      try{
        const fileName=installerFileName(selected[0],targetArch);
        const handle=await savePicker(pageWindow,{suggestedName:fileName,types:[{description:'Windows installer',accept:{'application/octet-stream':['.exe']}}]});
        need(!stopped(),'Download cancelled');
        stub=await nativeStub(targetArch);
        need(!stopped(),'Download cancelled');
        sink=await handle.createWritable();
        need(!stopped(),'Download cancelled');
        await buildArchive(sink,stub,selected,(item,notify,cancelled)=>downloadChunks(item,notify,cancelled,{stream:useStream,onTransport:e=>{transportStatus.textContent=uiDiagnostic(e.mode,lang)+' · offset '+e.offset+' bytes';}}),(msg,progress)=>{
          if(!progress)return;
          const part=selected.findIndex(x=>x.identity===progress.identity);
          working(downloadStatus,part===0?L('מוריד את האפליקציה. אפשר להמשיך לעבוד, רק לא לסגור את הדף.','Downloading the app. Keep this page open.'):part>0?L('מוריד רכיב עזר '+part+' מתוך '+(selected.length-1)+'…','Downloading support component '+part+' of '+(selected.length-1)+'…'):t('מסיים שמירה…'));
          const pct=progress.total?Math.min(100,Math.floor(progress.received/progress.total*100)):0;
          const elapsed=Math.max(1,(performance.now()-begun)/1000),mb=n=>Math.round(n/1048576),speed=progress.received/elapsed;
          const left=speed>0?Math.ceil((progress.total-progress.received)/speed):0;
          progressBar.value=pct;
          progressText.textContent=pct+'% · '+mb(progress.received)+L(' מתוך ',' of ')+mb(progress.total)+' MB'+
            (elapsed>5&&left>0?' · '+(left<60?L('פחות מדקה לסיום','less than a minute left'):L('עוד כ-'+Math.ceil(left/60)+' דקות','about '+Math.ceil(left/60)+' min left')):'');
        },stopped);
        need(!stopped(),'Download cancelled');
        cancel.disabled=true;working(downloadStatus,t('מסיים שמירה…'));
        await sink.close();sink=null;progressBar.value=100;progressPanel.hidden=true;
        working(downloadStatus,'✓ '+L('הקובץ נשמר: ','File saved: ')+fileName,false);nextSteps.hidden=false;nextSteps.scrollIntoView?.({block:'nearest'});
      }catch(e){
        if(sink)await sink.abort().catch(()=>{});
        progressPanel.hidden=true;
        if(e.name==='AbortError'||cancelled||e.message==='Download cancelled')working(downloadStatus,t('השמירה בוטלה. לא נשמר מתקין חדש.'),false);
        else{working(downloadStatus,'');reportFailure=diagnosticFailure(e.message);failure=(e.name&&e.name!=='Error'?e.name+': ':'')+e.message;}
      }
      finally{pageWindow.removeEventListener('beforeunload',leave);controls.forEach((el,i)=>el.disabled=previous[i]);busy=false;cancel.disabled=true;check.disabled=false;planButton.disabled=!planSelect.options.length;auto.disabled=false;save.disabled=ready!==selected;}
      if(failure&&host.isConnected)showProblem(failure,()=>save.onclick(),()=>autoReady?auto.onclick():planButton.onclick());
    };
    planButton.onclick=async()=>{
      if(busy)return;busy=true;auto.disabled=true;invalidate();const attempt=revision;planButton.disabled=true;check.disabled=true;planning=true;cancelled=false;cancel.disabled=false;netLog.bad.clear();planNotice('Inspecting ');
      let failure=null;
      try{
        const selection={index:Number(planSelect.value),arch:shadow.querySelector('#arch').value,os:shadow.querySelector('#os').value,http:shadow.querySelector('#allowHttp').checked};
        need(planSelect.options.length>0,'No compatible main package');
        const plan=await planCandidates(candidates,selection.index,selection.arch,selection.os,planNotice,selection.http,undefined,undefined,()=>cancelled||revision!==attempt||!host.isConnected);
        if(family)need(matchesFamily(plan.main.file.identifier,family)&&plan.main.manifest.name.toLowerCase()===family.split('_')[0].toLowerCase(),'Main package identity mismatch');
        need(revision===attempt&&host.isConnected&&productId(location.href)===id&&selection.index===Number(planSelect.value)&&selection.arch===shadow.querySelector('#arch').value&&selection.os===shadow.querySelector('#os').value&&selection.http===shadow.querySelector('#allowHttp').checked,'Selection changed during inspection; repeat the check');
        reportPlan=diagnosticPlan(plan);reportFailure=null;planResult.textContent=JSON.stringify(reportPlan,null,2);
        need(stubAvailable(selection.arch),'Native installer for this target is not included in this build');need(!plan.warnings.length,'Uninspected candidates; review before packaging');
        ready=packagePlan(namedPlan(plan,productTitle,family));save.disabled=false;showReady(plan);
      }catch(e){failure=e;}
      finally{planning=false;cancel.disabled=true;busy=false;planButton.disabled=!planSelect.options.length;auto.disabled=false;check.disabled=false;}
      if(failure)planFailed(failure,attempt,()=>planButton.onclick());
    };
    const planFailed=(e,attempt,again)=>{
      ready=null;save.disabled=true;
      if(!host.isConnected||revision!==attempt)return;
      if(cancelled||e.message==='Download cancelled'){planNotice(L('הבדיקה בוטלה.','Check cancelled.'));return;}
      if(!reportPlan||!/not included in this build/.test(e.message))reportPlan=null;
      reportFailure=diagnosticFailure(e.message);planResult.textContent=JSON.stringify(reportFailure,null,2);
      planNotice(L('עדיין לא נמצאה גרסה שאפשר לשמור.','No version is ready to save yet.'));showProblem(e.message,again);
    };
    auto.onclick=async()=>{
      if(busy||!family)return;busy=true;invalidate();const attempt=revision;
      auto.disabled=true;planButton.disabled=true;check.disabled=true;planning=true;cancelled=false;cancel.disabled=false;netLog.bad.clear();planNotice('Checking version ');
      const arch=shadow.querySelector('#arch'),os=shadow.querySelector('#os'),http=shadow.querySelector('#allowHttp'),market=shadow.querySelector('#market');
      const target={arch:arch.value,os:os.value,http:http.checked,main:planSelect.value,market:market.value};
      let failure=null;
      try{
        need(stubAvailable(target.arch),'Native installer for this target is not included in this build');
        const result=await autoPlan(candidates,family,target.arch,target.os,planNotice,target.http,undefined,()=>cancelled||revision!==attempt||!host.isConnected);
        need(revision===attempt&&host.isConnected&&productId(location.href)===id&&arch.value===target.arch&&os.value===target.os&&http.checked===target.http&&planSelect.value===target.main&&market.value===target.market,'Selection changed; repeat the check');
        planSelect.value=String(result.candidate.index);
        ready=packagePlan(namedPlan(result.plan,productTitle,family));save.disabled=false;showReady(result.plan);
        reportPlan=diagnosticPlan(result.plan);reportFailure=null;planResult.textContent=JSON.stringify(reportPlan,null,2);
      }catch(e){failure=e;}
      finally{planning=false;cancel.disabled=true;busy=false;auto.disabled=false;planButton.disabled=!planSelect.options.length;check.disabled=false;}
      if(failure)planFailed(failure,attempt,()=>auto.onclick());
    };
    check.onclick=async()=>{
      if(busy)return;busy=true;autoReady=false;invalidate();const attempt=revision;let failure=null;netReset();startButton(false);check.disabled=true;working(catalogStatus,L('מחפש את האפליקציה אצל מיקרוסופט…','Looking up the app at Microsoft…'));out.textContent=t('Checking Microsoft endpoints…');links.replaceChildren();clearOffers();planPanel.hidden=true;planSelect.replaceChildren();planResult.textContent='';candidates=[];family=null;
      try{
        const urls=endpoints(id,shadow.querySelector('#market').value);
        const market=shadow.querySelector('#market').value;
        const target=targetProfile(market,shadow.querySelector('#arch').value,shadow.querySelector('#os').value);
        const catalog=discoverCatalog(id,market);
        const r=await Promise.allSettled([catalog,getJSON(urls.manifest).then(parseManifest),catalog.then(c=>resolveFE3(c.categories,market,target.arch,target.os))]);
        if(revision!==attempt||!host.isConnected||current!==id||shadow.querySelector('#market').value!==market)return;
        reportDiscovery=diagnosticDiscovery(id,target,r);reportPlan=null;reportProbe=null;reportFailure=null;
        out.textContent=JSON.stringify(reportDiscovery,null,2);
        const binding=selectProductBinding(id,r[0].status==='fulfilled'?r[0].value.families||[]:[]);
        family=binding.family;productTitle=family&&r[0].status==='fulfilled'?r[0].value.title||'':'';
        const offers=classifyOffers(r[1].status==='fulfilled'?r[1].value:[],r[2].status==='fulfilled'?r[2].value.files:[],family,target.arch);
        wingetTarget={id,family,publisher:r[0].status==='fulfilled'?r[0].value.publisher||'':'',title:r[0].status==='fulfilled'?r[0].value.title||'':'',arch:target.arch};
        wingetPanel.hidden=!(offers.compatible||!offers.official.length);
        officialPanel.hidden=!offers.official.length;
        otherOptions.hidden=false;otherOptions.open=!offers.compatible&&!!offers.official.length;
        renderOfflineNotice(offers,storeLicenseInfo,win32LicenseInfo,win32Recommendation,lang);
        for(const item of offers.official){
          const a=document.createElement('a');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';
          a.textContent=t('מתקין ')+item.type+' · '+(item.architecture||t('לא ידוע'))+' · '+(item.version||t('גרסה לא ידועה'));
          const row=document.createElement('div');row.append(a);
          const status=document.createElement('small');status.textContent=' · '+({match:t('תואם לארכיטקטורת היעד'),unknown:t('תאימות לא ידועה'),different:t('ארכיטקטורה אחרת')})[item.compatibility];row.append(status);
          if(item.compatibility==='match'){row.style.borderInlineStart='3px solid #1463ad';row.style.paddingInlineStart='8px';status.style.fontWeight='600';}
          if(/^[a-f0-9]{64}$/.test(item.sha256||'')){
            const copy=document.createElement('button');copy.className='secondary';copy.textContent=t('העתק SHA-256');
            const hash=document.createElement('small');hash.dir='ltr';hash.textContent=item.sha256;hash.style.display='block';
            copy.onclick=async()=>{try{await document.defaultView.navigator.clipboard.writeText(item.sha256);copy.textContent=t('הועתק');}catch{hash.hidden=false;copy.textContent=t('SHA-256 (להעתקה ידנית)');}};
            row.append(document.createElement('br'),copy,hash);
          }else{const hash=document.createElement('small');hash.textContent=t(' · אין SHA-256 בקטלוג');row.append(hash);}
          officialLinks.append(row);
        }
        renderEncryptedNotice(offers,encryptedNotice,encryptedDetails,lang);
        candidates=offers.main;startButton(offers.compatible>0);
        refreshChoices();
        if(offers.encryptedOnly)planPanel.hidden=true;
        const name=r[0].status==='fulfilled'?r[0].value.title||'':'';
        if(offers.compatible&&!offers.encryptedOnly)working(catalogStatus,'✓ '+(name?L('נמצאה האפליקציה: ','App found: ')+name:L('האפליקציה נמצאה.','App found.')),false);
        else if(offers.encryptedOnly)working(catalogStatus,'');
        else if(offers.official.length)working(catalogStatus,L('את האפליקציה הזו מורידים ישירות מהמפתח. הקישורים מופיעים למטה.','This app is downloaded directly from its developer. The links are below.'),false);
        else if(r[2].status!=='fulfilled'){working(catalogStatus,'');failure=r[2].reason?.message||'Unknown failure';}
        else working(catalogStatus,L('לא נמצא קובץ שאפשר להוריד לאפליקציה הזו. אפשר לנסות ארץ חנות אחרת בהגדרות המתקדמות.','No downloadable file was found for this app. You can try another Store country in Advanced settings.'),false);
        if(r[2].status==='fulfilled')for(const f of r[2].value.files){
          if(!f.url)continue;
          const a=document.createElement('a');a.href=f.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=(f.identifier||f.name)+' – candidate, not verified for offline install';links.append(a,document.createElement('br'));
        }
      }catch(e){reportFailure=diagnosticFailure(e.message);out.textContent=JSON.stringify(reportFailure,null,2);working(catalogStatus,'');failure=e.message;}finally{busy=false;check.disabled=false;planButton.disabled=!planSelect.options.length;}
      if(!host.isConnected||revision!==attempt)return;
      if(failure){reportFailure=diagnosticFailure(failure);showProblem(failure,()=>check.onclick());return;}
      // One click covers the whole preparation. Saving stays a separate click.
      if(autoReady&&!planPanel.hidden)await auto.onclick();
    };
    document.documentElement.append(host);
    if(manualTargetArch&&available(manualTargetArch))applyTarget({arch:manualTargetArch,source:'manual'});
    else void detectTargetArchitecture(document.defaultView?.navigator).then(applyTarget);
  }
  setInterval(refresh,700);refresh();
})();
