"""Deterministic valid and malformed parser seeds; no real package payloads."""
import hashlib
import io
import json
import pathlib
import struct
import sys
import zipfile

root=pathlib.Path(sys.argv[1])
a=root/"archive";m=root/"manifest"
a.mkdir(parents=True,exist_ok=True);m.mkdir(parents=True,exist_ok=True)
payload=b"synthetic preflight bytes"
item={"file":"main.msix","sha256":hashlib.sha256(payload).hexdigest(),"identity":"Example.App_1.0.0.0_x64__0000000000000"}
v1={"version":1,"files":[item]}
v2={"version":2,"displayNameUtf8":"Fixture".encode().hex(),"target":"x64","files":[item]}
v3={"version":3,"displayNameUtf8":v2["displayNameUtf8"],"target":"x64","mainKind":"store-msix","files":[item]}
for i,obj in enumerate([v1,v2,v3]):
    raw=json.dumps(obj,separators=(",",":")).encode()
    (m/f"valid-{i}").write_bytes(raw)
    for wide in [False,True]:
        b=io.BytesIO()
        with zipfile.ZipFile(b,"w",compression=zipfile.ZIP_STORED) as z:
            for name,data in [("manifest.json",raw),("main.msix",payload)]:
                if wide:
                    with z.open(name,"w",force_zip64=True) as f:f.write(data)
                else:z.writestr(name,data)
            z.comment=b"\0"*24
        data=bytearray(b.getvalue())
        if wide:
            pos=len(data)-46
            count,size,offset=struct.unpack_from("<HII",data,pos+10)
            end64=struct.pack("<IQHHIIQQQQ",0x06064b50,44,45,45,0,0,count,count,size,offset)
            locator=struct.pack("<IIQI",0x07064b50,0,pos,1)
            struct.pack_into("<HHII",data,pos+8,0xffff,0xffff,0xffffffff,0xffffffff)
            data[pos:pos]=end64+locator
        for prefix in [b"",b"MZ"+b"\0"*250]:
            data[-24:]=struct.pack("<8sQQ",b"MSOZIP01",len(prefix),len(data))
            (a/f"valid-{i}-{int(wide)}-{len(prefix)}").write_bytes(prefix+data)
(m/"malformed").write_bytes(b'{"version":2,"displayNameUtf8":"zz","target":"x64","files":[]}')
(a/"malformed").write_bytes(b"MSOZIP01"+b"\xff"*16)
