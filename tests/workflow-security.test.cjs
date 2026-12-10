const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..','.github','workflows');
// Workflows use block-style YAML steps. Reject checkout outside the supported
// shape, duplicate credentials fields and values other than literal false.
function checkoutSteps(source){
 const lines=source.split(/\r?\n/),steps=[];
 for(let i=0;i<lines.length;i++){
  const line=lines[i];if(/^\s*#/.test(line))continue;
  if(!/\bactions\/checkout@/i.test(line))continue;
  const match=line.match(/^(\s*)-\s+uses:\s*['"]?actions\/checkout@[a-f0-9]{40}['"]?\s*(?:#.*)?$/);
  assert(match,'Checkout must use a pinned block-style step: '+line.trim());
  const indent=match[1].length;let end=i+1;
  while(end<lines.length&&(!lines[end].trim()||/^\s*#/.test(lines[end])||lines[end].match(/^ */)[0].length>indent))end++;
  const block=lines.slice(i+1,end);
  const withIndex=block.findIndex(s=>new RegExp('^ {'+(indent+2)+'}with:\\s*(?:#.*)?$').test(s));
  assert(withIndex>=0,'Checkout must have a with block');
  let last=withIndex+1;
  while(last<block.length&&(!block[last].trim()||/^\s*#/.test(block[last])||block[last].match(/^ */)[0].length>indent+2))last++;
  const settings=block.slice(withIndex+1,last).filter(s=>/^\s*persist-credentials\s*:/.test(s));
  assert.equal(settings.length,1,'Checkout must declare exactly one persist-credentials setting');
  assert.match(settings[0],new RegExp('^ {'+(indent+4)+'}persist-credentials:\\s+false\\s*(?:#.*)?$'));
  steps.push(i+1);
 }
 return steps;
}
test('every workflow checkout disables persisted credentials',()=>{
 let count=0;
 for(const name of fs.readdirSync(root).filter(x=>/\.ya?ml$/.test(x))){
  try{count+=checkoutSteps(fs.readFileSync(path.join(root,name),'utf8')).length;}
  catch(e){throw Error(name+': '+e.message);}
 }
 assert(count>0,'No checkout steps found');console.log('CHECKOUT_CREDENTIALS_PASS '+count);
});
test('checkout guard rejects missing, true, or duplicate credential settings',()=>{
 const line='      - uses: actions/checkout@'+'a'.repeat(40)+'\n';
 const withBlock=line+'        with:\n';
 assert.throws(()=>checkoutSteps(line));
 assert.throws(()=>checkoutSteps(withBlock+'          persist-credentials: true\n'));
 assert.throws(()=>checkoutSteps(withBlock+'          persist-credentials: false\n          persist-credentials: true\n'));
 assert.deepEqual(checkoutSteps(withBlock+'          persist-credentials: false\n'),[1]);
});
