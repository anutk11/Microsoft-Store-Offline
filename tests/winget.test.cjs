
const test=require('node:test'),assert=require('node:assert/strict');
const w=require(process.env.STOREPACK_TEST_ENGINE||'../userscript/Microsoft-Store-Offline.user.js');
const hash='a'.repeat(64),sha='b'.repeat(40),family='Example.App_8wekyb3d8bbwe',target={id:'9WZDNCRFHVN5',family,publisher:'Example Inc.',title:'Example App',arch:'x64'};
const header='PackageIdentifier: Example.App\nPackageVersion: 2.0\nInstallerType: msi\nPackageFamilyName: '+family+'\nManifestType: installer\nManifestVersion: 1.6.0\nInstallers:\n';
const row=(arch='x64',url='https://example.org/app.msi',digest=hash)=>'  - Architecture: '+arch+'\n    InstallerUrl: '+url+'\n    InstallerSha256: '+digest+'\n    Scope: machine\n';
const yaml=header+row('x86')+row('x64')+row('neutral');
test('Winget YAML root defaults and architecture filtering',()=>{
 const p=w.parseWingetYaml(yaml);assert.equal(p.installers.length,3);
 const rows=w.wingetInstallerRows(p,null,target);assert.deepEqual(rows.map(x=>x.arch),['x64','neutral']);assert.equal(rows[0].match,3);
 assert.equal(rows[0].sha256,hash);assert.equal(rows[0].scope,'machine');
 assert.throws(()=>w.parseWingetYaml(yaml+'    InstallerSha256: '+hash+'\n'),/Duplicate/);
 assert.throws(()=>w.parseWingetYaml(yaml.replace('InstallerType: msi','InstallerType: &x msi')));
 assert.throws(()=>w.parseWingetYaml(yaml.replace('ManifestVersion: 1.6.0','ManifestVersion: [1,6,0]')));
});
test('strict identity and manifest validation',()=>{
 const p=w.parseWingetYaml(yaml),bad={...target,family:'Example.Other_8wekyb3d8bbwe'};
 assert.deepEqual(w.wingetInstallerRows(p,null,bad),[]);
 const noFamily=w.parseWingetYaml(yaml.replace('PackageFamilyName: '+family+'\n',''));
 const locale={PackageIdentifier:'Example.App',PackageVersion:'2.0',ManifestType:'defaultLocale',Publisher:'Example Inc.',PackageName:'Example App'};
 assert.equal(w.wingetInstallerRows(noFamily,locale,target).length,2);
 assert.deepEqual(w.wingetInstallerRows(noFamily,{...locale,Publisher:'Example Fraud'},target),[]);
 assert.deepEqual(w.wingetInstallerRows(noFamily,{...locale,PackageName:'Example Apps'},target),[]);
 const product=w.parseWingetYaml(yaml.replace('PackageFamilyName: '+family,'ProductId: '+target.id));assert.equal(w.wingetInstallerRows(product,null,target)[0].match,2);
 for(const invalid of [header+row('x64','http://example.org/a'),header+row('x64','https://example.org/a','bad'),header+row().replace('    InstallerSha256: '+hash+'\n','')])assert.deepEqual(w.wingetInstallerRows(w.parseWingetYaml(invalid),null,target),[]);
 const msix=w.parseWingetYaml(yaml.replace('InstallerType: msi','InstallerType: msix'));assert.equal(w.wingetInstallerRows(msix,null,target)[0].signatureUnknown,true);
});
const storage=()=>{const m=new Map();return {get:k=>m.get(k),set:(k,v)=>m.set(k,v)};};
function fixture(url){
 assert(w.wingetEndpoint(url));
 if(url.endsWith('git/ref/heads/master'))return {status:200,text:JSON.stringify({ref:'refs/heads/master',object:{type:'commit',sha}})};
 if(url.includes('/contents/'))return {status:200,text:JSON.stringify([{name:'2.0',type:'dir',path:'manifests/e/Example/App/2.0'}])};
 if(url.endsWith('.installer.yaml'))return {status:200,text:yaml};
 return {status:404,text:''};
}
test('Winget cache positive and negative, bounded rate limit',async()=>{
 const s=storage();let calls=0;const get=async u=>{calls++;return fixture(u);};
 const a=await w.lookupWinget(target,'Example.App',get,s,()=>1000);assert.equal(a.rows.length,2);assert.equal(a.cached,false);const n=calls;
 const b=await w.lookupWinget(target,'Example.App',get,s,()=>2000);assert.equal(b.cached,true);assert.equal(calls,n);
 const negative=storage(),miss=async u=>u.endsWith('master')?fixture(u):{status:404,text:''};
 assert.equal((await w.lookupWinget(target,'Example.Missing',miss,negative,()=>1000)).rows.length,0);
 assert.equal((await w.lookupWinget(target,'Example.Missing',()=>{throw Error('must not fetch');},negative,()=>2000)).cached,true);
 for(const code of [403,429]){
  const limited=storage();let hits=0;const denied=async()=>{hits++;return {status:code,text:''};};
  await assert.rejects(w.lookupWinget(target,'Example.App',denied,limited,()=>1000),/rate limit/);
  await assert.rejects(w.lookupWinget(target,'Example.App',denied,limited,()=>2000),/rate limit/);assert.equal(hits,1);
 }
});
test('PowerShell verification is digest comparison and URL policy is narrow',()=>{
 assert.match(w.wingetHashCommand(hash),/Get-FileHash.*-ieq/);assert.throws(()=>w.wingetHashCommand("';evil"));
 assert(!w.wingetEndpoint('https://api.github.com/repos/other/winget-pkgs/git/ref/heads/master'));
 assert(!w.wingetEndpoint('https://raw.githubusercontent.com/microsoft/winget-pkgs/master/manifests/e/Example/App/2.0/Example.App.installer.yaml'));
});
