const test=require('node:test');
const assert=require('node:assert/strict');
const {productId,endpoints,packageType,parseCatalog,parseManifest,cookieEnvelope}=require('../userscript/Microsoft-Store-Offline.user.js');
test('recognize detail routes',()=>{
 for(const p of ['/detail/9wzdncrfj3pt','/detail/media-player/9wzdncrfj3pt?hl=he','/en-us/detail/9wzdncrfj3pt/']) assert.equal(productId('https://apps.microsoft.com'+p),'9WZDNCRFJ3PT');
 assert.equal(productId('https://apps.microsoft.com/search?id=9wzdncrfj3pt'),null);
 assert.equal(productId('https://example.com/detail/9wzdncrfj3pt'),null);
 assert.equal(productId('invalid'),null);
});
test('only valid endpoint inputs',()=>{assert.throws(()=>endpoints('../bad'));assert.throws(()=>endpoints('9WZDNCRFJ3PT','US&x'));assert.match(endpoints('9WZDNCRFJ3PT').catalog,/catalogIds=4/);});
test('classify package formats without guessing',()=>{assert.equal(packageType('MsixBundle'),'msix');assert.equal(packageType('.eappxbundle'),'encrypted');assert.equal(packageType('exe'),'win32');assert.equal(packageType('foo'),'unknown');});
test('parse catalog fixture',()=>{const p=parseCatalog({Product:{DisplaySkuAvailabilities:[{Sku:{SkuId:'0015',Properties:{Packages:[{PackageId:'sample',PackageFormat:'MsixBundle',Architectures:['x64'],FulfillmentData:'{"WuCategoryId":"category"}'}]}}}]}});assert.equal(p[0].kind,'msix');assert.equal(p[0].wuCategoryId,'category');assert.deepEqual(p[0].architectures,['x64']);});
test('unknown catalog schema fails',()=>assert.throws(()=>parseCatalog({})));
test('parse original installer metadata and reject unsafe URLs',()=>{const installers=parseManifest({Data:{Versions:[{PackageVersion:'1',Installers:[{InstallerType:'exe',Architecture:'x64',InstallerUrl:'https://vendor.example/setup.exe',InstallerSha256:'a'.repeat(64)},{InstallerUrl:'javascript:alert(1)'},{InstallerUrl:'http://vendor.example/setup.exe'}]}]}});assert.equal(installers.length,1);assert.equal(installers[0].sha256,'a'.repeat(64));assert.equal(installers[0].kind,'win32');});
test('missing digest remains unverified',()=>{assert.equal(parseManifest({data:{Versions:[{Installers:[{InstallerUrl:'https://vendor.example/a.exe'}]}]}})[0].sha256,null);});
test('unexpected manifest schema fails',()=>assert.throws(()=>parseManifest({})));
test('anonymous SOAP cookie envelope',()=>{const s=cookieEnvelope('12345678-1234-1234-1234-123456789abc','2026-12-09T20:00:00Z');assert.match(s,/GetCookie/);assert.match(s,/2026-12-09T20:05:00.000Z/);assert.match(s,/ClientMSA/);});
test('SOAP input validation',()=>{assert.throws(()=>cookieEnvelope('<bad>','2026-12-09T20:00:00Z'));assert.throws(()=>cookieEnvelope('12345678-1234-1234-1234-123456789abc','invalid'));});
