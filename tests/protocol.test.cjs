const test=require('node:test'),assert=require('node:assert/strict');
const f=require('../userscript/Microsoft-Store-Offline.user.js');
test('FE3 HTTP CDN candidates upgrade without allowing other hosts or ports',()=>{
 assert.equal(f.httpsCdnCandidate('http://tlu.dl.delivery.mp.microsoft.com/a?P1=123'),'https://tlu.dl.delivery.mp.microsoft.com/a?P1=123');
 for(const u of ['http://example.org/a','http://user@tlu.dl.delivery.mp.microsoft.com/a','https://tlu.dl.delivery.mp.microsoft.com:444/a','ftp://tlu.dl.delivery.mp.microsoft.com/a','https://tlu.dl.delivery.mp.microsoft.com.evil.org/a'])assert.equal(f.httpsCdnCandidate(u),null);
});
test('SHA256 metadata must be explicit and consistent',()=>{
 const node=(v,alg='SHA256')=>({localName:'AdditionalDigest',textContent:v,getAttribute:()=>alg});
 const file=(children,alg='SHA1')=>({children,getAttribute:()=>alg});
 const h='a'.repeat(64),other='b'.repeat(64);
 assert.equal(f.fileSha256(file([node(h)]),'c'.repeat(40)),h);
 assert.equal(f.fileSha256(file([node(h),node(other)]),'c'.repeat(40)),null);
 assert.equal(f.fileSha256(file([],'SHA1'),h),null);
 assert.equal(f.fileSha256(file([],'SHA256'),h),h);
 assert.equal(f.fileSha256(file([node(h,'NotSHA256')]),'c'.repeat(40)),null);
});

test('alternate catalog schema extracts only valid unique categories',()=>{
 const id='12345678-1234-1234-1234-123456789abc';
 assert.deepEqual(f.edgeCategories({Payload:{Skus:[{FulfillmentData:JSON.stringify({WuCategoryId:id})},{FulfillmentData:{WuCategoryId:id.toUpperCase()}},{FulfillmentData:'bad'}]}}),[id]);
 assert.throws(()=>f.edgeCategories({}));
});
test('catalog discovery falls back without credentials',async()=>{
 const calls=[],id='12345678-1234-1234-1234-123456789abc';
 const r=await f.discoverCatalog('9WZDNCRFJ3PT','US',async url=>{calls.push(url);if(url.includes('displaycatalog'))throw Error('HTTP 403');return {Payload:{Skus:[{FulfillmentData:{WuCategoryId:id}}]}};});
 assert.equal(r.source,'StoreEdge products');assert.deepEqual(r.categories,[id]);assert.equal(calls.length,2);assert.match(r.errors[0],/403/);
 await assert.rejects(f.discoverCatalog('9WZDNCRFJ3PT','US',async()=>{throw Error('HTTP 403');}),/StoreEdge products/);
});
