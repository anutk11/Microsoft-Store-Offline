const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('VERSION is canonical and all checked-in mirrors agree',()=>{
 const v=read('VERSION').trim();assert.match(v,/^\d+\.\d+\.\d+$/);
 const script=read('userscript/Microsoft-Store-Offline.user.js');
 assert.equal(script.match(/^\/\/ @version\s+(\S+)$/m)?.[1],v);
 assert.equal(script.match(/StorePack Offline · (\d+\.\d+\.\d+) · Windows/)?.[1],v);
 assert.equal(JSON.parse(read('extension/manifest.json')).version,v);
 assert.equal(read('README.md').match(/^\*\*(\d+\.\d+\.\d+) RC1 —/m)?.[1],v);
});
