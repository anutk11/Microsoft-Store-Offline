"""Synthetic archive acceptance tests. No Windows deployment or network."""
import io
import random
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
        p = subprocess.run([str(exe),'--archive-check',str(path)],capture_output=True, text=True, errors='replace', timeout=30)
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
    check('manifest above one MiB',archive([('manifest.json',b'x'*(1024*1024+1)),items[1]]),False)
    check('manifest at exact one MiB',archive([('manifest.json',b'x'*(1024*1024)),items[1]]),True)
    check('entry count above maximum',archive(items[:2]+[(f'dep-{i:03}.msix',b'x') for i in range(1,129)]),False)
    check('entry count at maximum',archive(items[:2]+[(f'dep-{i:03}.msix',b'x') for i in range(1,128)]),True)
    b=bytearray(archive());p=b.index(b'PK\x01\x02');struct.pack_into('<I',b,p+38,0xA0000000);check('Unix symlink entry',b,False)
    b=bytearray(archive());p=b.index(b'PK\x01\x02');struct.pack_into('<I',b,p+38,0x400);check('DOS reparse attribute',b,False)
    b=bytearray(archive());p=b.index(b'PK\x01\x02');q=b.index(b'PK\x01\x02',p+46);struct.pack_into('<I',b,q+42,0);check('aliased local entry',b,False)
    b=bytearray(archive(zip64=True));p=b.index(b'PK\x06\x06');struct.pack_into('<Q',b,p+40,0xffffffffffffffff);check('ZIP64 central size overflow',b,False)
    # Exercise CRC across native one-MiB read boundaries using independent
    # Python zipfile CRCs. The data is deterministic, not compressed.
    rng = random.Random(20261210)
    large = rng.randbytes(3*1024*1024+17)
    check('multi-chunk CRC ZIP64',archive([('manifest.json',b'{}'),('main.msix',large)],zip64=True,descriptor=True),True)
    b=bytearray(archive([('manifest.json',b'{}'),('main.msix',large)],zip64=True))
    b[b.index(large[:32])+1024*1024]^=1
    check('CRC corruption across chunk boundary',b,False)
    # Mutate one bit in structural records and payload, and require that
    # malformed geometry, flags, names or CRCs never pass validation.
    original=archive(zip64=True,descriptor=True)
    p=original.index(b'PK\x01\x02')
    for label,off in [('central signature',p),('central flags',p+9),('central compression',p+10),
                      ('central CRC',p+16),('central name length',p+28),('central disk',p+34),
                      ('local signature',len(prefix)),('local flags',len(prefix)+7),
                      ('local name length',len(prefix)+26),('footer magic',len(original)-24)]:
        b=bytearray(original);b[off]^=0x40;check('mutated '+label,b,False)
print('ARCHIVE_FIXTURES_PASS')
