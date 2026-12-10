'use strict';
(()=>{
  function parseProduct(raw){
    const s=String(raw||'').trim();
    if(/^[A-Z0-9]{12,16}$/i.test(s))return s.toUpperCase();
    try{
      const u=new URL(s),p=u.pathname.split('/').filter(Boolean),id=p.at(-1);
      if(u.origin==='https://apps.microsoft.com'&&p.includes('detail')&&/^[A-Z0-9]{12,16}$/i.test(id||''))return id.toUpperCase();
    }catch{}
    return null;
  }
  const id=parseProduct(new URL(location.href).searchParams.get('id'));
  const product=document.getElementById('product'),form=document.getElementById('productForm');
  product.value=id?'https://apps.microsoft.com/detail/'+id:'';
  document.getElementById('empty').hidden=!!id;
  // Only a validated ID is handed to the existing application engine.
  Object.defineProperty(globalThis,'StorePackProductUrl',{value:()=>id?'https://apps.microsoft.com/detail/'+id:'',writable:false,configurable:false});
  form.addEventListener('submit',e=>{
    e.preventDefault();const next=parseProduct(product.value);
    if(!next){document.getElementById('formStatus').textContent='יש להזין קישור תקין מחנות Microsoft או מזהה מוצר.';return;}
    if(next===id)return;
    location.href=chrome.runtime.getURL('app.html')+'?id='+encodeURIComponent(next);
  });
})();
