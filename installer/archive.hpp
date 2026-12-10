#pragma once
// Strict Store-only ZIP/ZIP64 reader for our own archive format.
// Bounded reads and callback-based copying. All offsets are relative to the declared ZIP span.
#include <algorithm>
#include <array>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <limits>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace msozip {
using U=std::uint64_t;
using B=std::vector<unsigned char>;
inline void ok(bool b,const char* m){if(!b)throw std::runtime_error(m);}
inline U add(U a,U b){ok(b<=UINT64_MAX-a,"ZIP offset overflow");return a+b;}
inline U le(const B& b,size_t p,size_t n){
    ok(n<=8&&p<=b.size()&&n<=b.size()-p,"Truncated ZIP field");
    U v=0;for(size_t i=0;i<n;++i)v|=U(b[p+i])<<(8*i);return v;
}
inline std::string str(const B& b,size_t p,size_t n){
    ok(p<=b.size()&&n<=b.size()-p,"Truncated ZIP string");
    return std::string(b.begin()+p,b.begin()+p+n);
}
struct Entry {std::string name;U size,local,data,crc;};
inline bool safeName(const std::string& n){
    if(n=="manifest.json")return true;
    const auto dot=n.find('.');
    if(dot==std::string::npos)return false;
    const auto stem=n.substr(0,dot),ext=n.substr(dot);
    if(ext!=".msix"&&ext!=".appx"&&ext!=".msixbundle"&&ext!=".appxbundle")return false;
    if(stem=="main")return true;
    return stem.size()==7&&stem.substr(0,4)=="dep-"&&
        std::all_of(stem.begin()+4,stem.end(),[](char c){return c>='0'&&c<='9';});
}
struct Extra {
    B zip64;bool present=false;
    explicit Extra(const B& b){
        for(size_t i=0;i<b.size();){
            ok(b.size()-i>=4,"Truncated ZIP extra");
            const auto id=le(b,i,2),n=le(b,i+2,2);i+=4;
            ok(n<=b.size()-i,"Truncated ZIP extra data");
            ok(id==1&&!present,"Unsupported or duplicate ZIP extra");
            zip64=B(b.begin()+i,b.begin()+i+static_cast<size_t>(n));present=true;i+=static_cast<size_t>(n);
        }
    }
    U take(U v,size_t& p){if(v!=0xffffffffULL)return v;U x=le(zip64,p,8);p+=8;return x;}
    void finish(size_t p){ok(p==zip64.size()&&(!present||p>0),"Unexpected ZIP64 fields");}
};
class Reader {
    std::ifstream f;
    U total=0,base=0,length=0;
    B read(U p,size_t n){
        ok(p<=total&&n<=total-p,"ZIP read outside file");
        ok(p<=static_cast<U>((std::numeric_limits<std::streamoff>::max)()),"ZIP seek overflow");
        B b(n);f.clear();f.seekg(static_cast<std::streamoff>(p));
        ok(bool(f),"ZIP seek failed");
        if(n){f.read(reinterpret_cast<char*>(b.data()),static_cast<std::streamsize>(n));ok(bool(f),"ZIP read failed");}
        return b;
    }
    B z(U p,size_t n){ok(p<=length&&n<=length-p,"ZIP read outside archive");return read(add(base,p),n);}
    static U crcUpdate(U crc,const B& b){
        // Standard CRC-32/ISO-HDLC; precompute the eight polynomial steps
        // for each byte. Keep identical archive validation at large sizes.
        static constexpr auto table=[](){
            std::array<std::uint32_t,256> t{};
            for(std::uint32_t i=0;i<256;++i){
                auto v=i;
                for(unsigned j=0;j<8;++j)v=(v>>1)^((v&1)?0xedb88320U:0U);
                t[i]=v;
            }
            return t;
        }();
        for(unsigned char c:b)crc=(crc>>8)^table[(crc^c)&255];
        return crc;
    }
public:
    std::vector<Entry> entries;
    explicit Reader(const std::filesystem::path& path):f(path,std::ios::binary){
        ok(bool(f),"Cannot open archive");f.seekg(0,std::ios::end);
        const auto end=f.tellg();ok(end>=46,"Missing ZIP footer");total=static_cast<U>(end);
        const auto footer=read(total-24,24);
        ok(str(footer,0,8)=="MSOZIP01","Missing MSO ZIP footer");
        base=le(footer,8,8);length=le(footer,16,8);
        ok(base<=total&&length==total-base&&length>=46,"Invalid ZIP span");
        if(base){ok(base>=2&&str(read(0,2),0,2)=="MZ","Invalid EXE prefix");}
        const U eocd=length-46;const auto e=z(eocd,22);
        ok(le(e,0,4)==0x06054b50&&le(e,20,2)==24,"Invalid ZIP end record");
        ok(le(e,4,2)==0&&le(e,6,2)==0&&le(e,8,2)==le(e,10,2),"Multi-disk ZIP unsupported");
        U count=le(e,10,2),cdSize=le(e,12,4),cd=le(e,16,4),cdEnd=eocd;
        if(count==0xffff||cdSize==0xffffffffULL||cd==0xffffffffULL){
            ok(eocd>=20,"Missing ZIP64 locator");const auto loc=z(eocd-20,20);
            ok(le(loc,0,4)==0x07064b50&&le(loc,4,4)==0&&le(loc,16,4)==1,"Invalid ZIP64 locator");
            const U off=le(loc,8,8);const auto r=z(off,56);
            ok(le(r,0,4)==0x06064b50&&le(r,4,8)==44&&add(off,56)==eocd-20,"Invalid ZIP64 end");
            ok(le(r,16,4)==0&&le(r,20,4)==0&&le(r,24,8)==le(r,32,8),"Multi-disk ZIP64 unsupported");
            const U nc=le(r,32,8),ns=le(r,40,8),nd=le(r,48,8);
            ok((count==0xffff||count==nc)&&(cdSize==0xffffffffULL||cdSize==ns)&&(cd==0xffffffffULL||cd==nd),"ZIP64 end mismatch");
            count=nc;cdSize=ns;cd=nd;cdEnd=off;
        }
        ok(count>=2&&count<=129&&cdSize<=1024*1024&&cd<=cdEnd&&cdSize==cdEnd-cd,"Invalid central directory");
        std::set<std::string> names;U p=cd;size_t mainCount=0;
        for(U i=0;i<count;++i){
            ok(p<=cdEnd&&46<=cdEnd-p,"Truncated central header");const auto h=z(p,46);
            ok(le(h,0,4)==0x02014b50&&le(h,10,2)==0,"Only stored ZIP entries supported");
            const U flags=le(h,8,2);
            ok(flags==0||flags==0x800||flags==8||flags==0x808,"Unsupported ZIP flags");
            ok(le(h,34,2)==0&&le(h,32,2)==0,"Unsupported disk or entry comment");
            const U n=le(h,28,2),x=le(h,30,2);
            ok(n>0&&n<=64&&x<=32&&46+n+x<=cdEnd-p,"Invalid central fields");
            const auto name=str(z(p+46,static_cast<size_t>(n)),0,static_cast<size_t>(n));
            ok(safeName(name)&&names.insert(name).second,"Unsafe or duplicate ZIP name");
            if(name.rfind("main.",0)==0)++mainCount;
            // Reject special Unix files, directories, DOS reparse attributes.
            const U attr=le(h,38,4),type=(attr>>16)&0170000;
            ok((type==0||type==0100000)&&!(attr&0x410),"Special ZIP entry unsupported");
            Extra ex(z(p+46+n,static_cast<size_t>(x)));size_t q=0;
            const U size=ex.take(le(h,24,4),q),compressed=ex.take(le(h,20,4),q),local=ex.take(le(h,42,4),q);ex.finish(q);
            ok(size==compressed&&size>0&&local<cd,"Invalid stored size or offset");
            if(name=="manifest.json")ok(size<=1024*1024,"Manifest too large");
            const U crc=le(h,16,4);
            ok(30<=cd-local,"Truncated local header");const auto l=z(local,30);
            ok(le(l,0,4)==0x04034b50&&le(l,6,2)==flags&&le(l,8,2)==0,"Local header mismatch");
            const U ln=le(l,26,2),lx=le(l,28,2);
            ok(ln==n&&lx<=32&&30+ln+lx<=cd-local,"Invalid local fields");
            ok(str(z(local+30,static_cast<size_t>(ln)),0,static_cast<size_t>(ln))==name,"Local name mismatch");
            Extra lex(z(local+30+ln,static_cast<size_t>(lx)));q=0;
            const U lu=lex.take(le(l,22,4),q),lc=lex.take(le(l,18,4),q);lex.finish(q);
            const U data=local+30+ln+lx;
            ok(size<=cd-data,"Entry exceeds data area");
            U next=data+size;
            if(flags&8){
                ok((lu==0||lu==size)&&(lc==0||lc==size)&&(le(l,14,4)==0||le(l,14,4)==crc),"Descriptor local metadata mismatch");
                const bool wide=size>=0xffffffffULL||le(l,18,4)==0xffffffffULL||le(l,22,4)==0xffffffffULL;
                const size_t dn=wide?24:16;
                ok(dn<=cd-next,"Truncated ZIP descriptor");const auto d=z(next,dn);
                ok(le(d,0,4)==0x08074b50&&le(d,4,4)==crc&&le(d,8,wide?8:4)==size&&le(d,wide?16:12,wide?8:4)==size,"ZIP descriptor mismatch");
                next+=dn;
            }else ok(lu==size&&lc==size&&le(l,14,4)==crc,"Local size or CRC mismatch");
            entries.push_back({name,size,local,data,crc});spans.push_back({local,next});p+=46+n+x;
        }
        ok(p==cdEnd&&mainCount==1&&names.count("manifest.json")==1,"Missing main/manifest or trailing central data");
        std::sort(spans.begin(),spans.end());U last=0;
        for(auto s:spans){ok(s.first==last&&s.second>s.first,"ZIP overlapping or noncontiguous entries");last=s.second;}
        ok(last==cd,"Unexpected bytes before central directory");
    }
    template<class Sink> void copy(const Entry& entry,Sink sink){
        const auto it=std::find_if(entries.begin(),entries.end(),[&](const Entry& e){return e.name==entry.name&&e.size==entry.size&&e.data==entry.data&&e.local==entry.local&&e.crc==entry.crc;});
        ok(it!=entries.end(),"Unknown archive entry");
        U crc=0xffffffffU,left=it->size,p=it->data;
        while(left){
            const auto n=static_cast<size_t>((std::min)(left,U(1024*1024)));
            auto bytes=z(p,n);crc=crcUpdate(crc,bytes);sink(bytes);p+=n;left-=n;
        }
        ok((crc^0xffffffffU)==it->crc,"ZIP CRC mismatch");
    }
    void verify(){for(const auto& e:entries)copy(e,[](const B&){});}
private:
    std::vector<std::pair<U,U>> spans;
};
}
