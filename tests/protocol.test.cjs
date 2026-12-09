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
