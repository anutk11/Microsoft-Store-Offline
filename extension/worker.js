'use strict';
// The clicked tab is the only web-page information accessed. No messages from
// pages or arbitrary URL proxy; no persistent access to browsing history.
function productId(raw){
  try{
    const u=new URL(raw),parts=u.pathname.split('/').filter(Boolean),id=parts.at(-1);
    return u.origin==='https://apps.microsoft.com'&&parts.includes('detail')&&/^[A-Z0-9]{12,16}$/i.test(id||'')?id.toUpperCase():null;
  }catch{return null;}
}
chrome.action.onClicked.addListener(tab=>{
  const id=productId(tab.url);
  chrome.tabs.create({url:chrome.runtime.getURL('app.html')+(id?'?id='+encodeURIComponent(id):'')});
});
