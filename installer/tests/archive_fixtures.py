"""Synthetic archive acceptance tests. No Windows deployment or network."""
import io
import pathlib
import struct
import subprocess
import sys
import tempfile
import zipfile

exe = pathlib.Path(sys.argv[1]).resolve()
prefix = b'MZ' + b'\0' * 250
items = [('manifest.json', b'{}'), ('main.msix', b'test package'), ('dep-001.appx', b'dep')]

def archive(entries=items, *, prefix=prefix, zip64=False, descriptor=False, compression=zipfile.ZIP_STORED):
    class NoSeek(io.BytesIO):
        def seekable(self): return False
        def seek(self, *args): raise io.UnsupportedOperation()
    b = NoSeek() if descriptor else io.BytesIO()
    with zipfile.ZipFile(b, 'w', compression=compression) as z:
        for name, data in entries:
            if zip64:
                with z.open(name, 'w', force_zip64=True) as f: f.write(data)
            else: z.writestr(name, data)
        z.comment = b'\0' * 24
    raw = bytearray(b.getvalue())
    if zip64:
        pos = len(raw)-46
        count, size, off = struct.unpack_from('<HII', raw, pos+10)
        end64 = struct.pack('<IQHHIIQQQQ', 0x06064b50,44,45,45,0,0,count,count,size,off)
        locator = struct.pack('<IIQI', 0x07064b50,0,pos,1)
        struct.pack_into('<HHII', raw,pos+8,0xffff,0xffff,0xffffffff,0xffffffff)
        raw[pos:pos] = end64 + locator
    raw[-24:] = struct.pack('<8sQQ', b'MSOZIP01', len(prefix), len(raw))
    return prefix + raw

with tempfile.TemporaryDirectory() as tmp:
    path = pathlib.Path(tmp)/'fixture.exe'
    def check(label, data, accept):
        path.write_bytes(data)
        p = subprocess.run([str(exe),'--archive-check',str(path)],capture_output=True, text=True, errors='replace')
        if (p.returncode == 0) != accept or (accept and 'ARCHIVE_CHECK_PASS' not in p.stdout):
            raise AssertionError((label,p.returncode,p.stdout,p.stderr))
        print('PASS', label)
    check('prefixed ZIP32',archive(),True)
    check('plain ZIP32',archive(prefix=b''),True)
    check('ZIP64 end and local extras',archive(zip64=True),True)
    check('streaming descriptor',archive(descriptor=True),True)
    check('ZIP64 streaming descriptor',archive(zip64=True,descriptor=True),True)
    check('traversal',archive(items+[('../bad.msix',b'x')]),False)
    check('duplicate',archive(items+[items[1]]),False)
    check('encrypted extension',archive(items+[('dep-002.emsix',b'x')]),False)
    check('missing manifest',archive(items[1:]),False)
    check('two main packages',archive(items+[('main.appx',b'x')]),False)
    check('compression forbidden',archive(compression=zipfile.ZIP_DEFLATED),False)
    check('truncation',archive()[:-1],False)
    b=bytearray(archive());b[b.index(b'test package')]^=1;check('payload CRC',b,False)
    b=bytearray(archive());b[-16]^=1;check('footer offset',b,False)
    b=bytearray(archive());p=b.index(b'PK\x01\x02');struct.pack_into('<I',b,p+42,0xfffffffe);check('bad local offset',b,False)
    b=bytearray(archive(descriptor=True));p=b.index(b'PK\x07\x08');b[p+4]^=1;check('descriptor CRC',b,False)
    b=bytearray(archive(zip64=True));p=b.index(b'PK\x06\x07');struct.pack_into('<Q',b,p+8,0xffffffffffffffff);check('bad ZIP64 locator',b,False)
print('ARCHIVE_FIXTURES_PASS')
