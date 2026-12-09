import base64,hashlib,json,pathlib,sys
source,stub,out=map(pathlib.Path,sys.argv[1:])
data=stub.read_bytes()
assert data[:2]==b'MZ' and len(data)<8*1024*1024
text=source.read_text(encoding='utf-8')
marker='const EMBEDDED_STUB = null; // @build-stub'
assert text.count(marker)==1
value=json.dumps({'base64':base64.b64encode(data).decode('ascii'),'sha256':hashlib.sha256(data).hexdigest()},separators=(',',':'))
out.parent.mkdir(parents=True,exist_ok=True)
out.write_text(text.replace(marker,'const EMBEDDED_STUB = '+value+'; // @build-stub'),encoding='utf-8')
print('Embedded native stub SHA256:',hashlib.sha256(data).hexdigest())
