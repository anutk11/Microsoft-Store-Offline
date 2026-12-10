"""Deterministic original installer icon; no external images or dependencies."""
import pathlib
import struct
import sys
import zlib

def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind+data)&0xffffffff)

def pixel(x,y):
    # Rounded blue square, open package, and white download arrow.
    dx=max(.13-x,0,x-.87);dy=max(.13-y,0,y-.87)
    if dx*dx+dy*dy>.075**2:return (0,0,0,0)
    blue=(25,92+int(y*35),168+int(y*26),255)
    if .24<=x<=.76 and .59<=y<=.79:
        if x<.30 or x>.70 or y>.73:return (255,255,255,255)
    if .455<=x<=.545 and .20<=y<=.49:return (255,255,255,255)
    if .39<=y<=.61 and abs(x-.5)<=.19*(.61-y)/.22:return (255,255,255,255)
    return blue

def png(size):
    raw=bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            samples=[pixel((x+(i+.5)/4)/size,(y+(j+.5)/4)/size) for i in range(4) for j in range(4)]
            alpha=sum(p[3] for p in samples)
            raw.extend([round(sum(p[c]*p[3] for p in samples)/alpha) if alpha else 0 for c in range(3)]+[round(alpha/16)])
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(raw,9))+chunk(b'IEND',b'')

def main():
    sizes=[16,24,32,48,64,128,256]
    images=[png(s) for s in sizes]
    offset=6+16*len(sizes)
    table=bytearray(struct.pack('<HHH',0,1,len(sizes)))
    for size,data in zip(sizes,images):
        table.extend(struct.pack('<BBBBHHII',size%256,size%256,0,0,1,32,len(data),offset))
        offset+=len(data)
    path=pathlib.Path(sys.argv[1])
    path.write_bytes(table+b''.join(images))

if __name__=='__main__':
    main()
