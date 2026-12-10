#pragma once
// Deliberately narrow canonical JSON grammar: no escape sequences, unknown keys,
// duplicate keys or numbers other than the version literal. ASCII package identifiers.
#include "archive.hpp"
#include <map>
namespace msomanifest {
struct Item {std::string file,sha256,identity;};
struct Display {unsigned version=1;std::string nameUtf8,target,mainKind;};
class Parser {
    const std::string& s;size_t p=0;
    void lit(const std::string& x){msozip::ok(s.compare(p,x.size(),x)==0,"Invalid canonical manifest");p+=x.size();}
    std::string field(size_t max,bool allowTilde=false){
        const auto start=p;
        while(p<s.size()&&s[p]!='"'){
            const char c=s[p++];
            msozip::ok((c>='a'&&c<='z')||(c>='A'&&c<='Z')||(c>='0'&&c<='9')||c=='.'||c=='-'||c=='_'||(allowTilde&&c=='~'),"Invalid manifest character");
            msozip::ok(p-start<=max,"Manifest field too long");
        }
        msozip::ok(p>start&&p<s.size(),"Empty or unterminated manifest field");
        auto value=s.substr(start,p-start);++p;return value;
    }
public:
    explicit Parser(const std::string& input):s(input){}
    std::vector<Item> parse(Display* display=nullptr){
        Display info;
        if(s.compare(0,12,"{\"version\":2")==0||s.compare(0,12,"{\"version\":3")==0){
            info.version=s[11]=='3'?3u:2u;lit(info.version==3?"{\"version\":3,\"displayNameUtf8\":\"":"{\"version\":2,\"displayNameUtf8\":\"");
            auto hex=field(1024);
            msozip::ok(hex.size()%2==0,"Invalid display name encoding");
            auto digit=[](char c)->unsigned{
                msozip::ok((c>='0'&&c<='9')||(c>='a'&&c<='f'),"Invalid display name encoding");
                return c<='9'?unsigned(c-'0'):unsigned(c-'a'+10);
            };
            for(size_t i=0;i<hex.size();i+=2)info.nameUtf8.push_back(static_cast<char>((digit(hex[i])<<4)|digit(hex[i+1])));
            lit(",\"target\":\"");info.target=field(5);
            msozip::ok(info.target=="x64"||info.target=="x86"||info.target=="arm64","Invalid installer target");
            if(info.version==3){lit(",\"mainKind\":\"");info.mainKind=field(16);msozip::ok(info.mainKind=="store-msix","Invalid main package kind");}
            lit(",\"files\":[");
        }else lit("{\"version\":1,\"files\":[");
        if(display)*display=info;
        std::vector<Item> items;std::set<std::string> seen,identities;
        do{
            if(!items.empty())lit(",");
            msozip::ok(items.size()<128,"Too many manifest files");
            lit("{\"file\":\"");auto file=field(64);
            lit(",\"sha256\":\"");auto hash=field(64);
            lit(",\"identity\":\"");auto identity=field(255,true);lit("}");
            msozip::ok(msozip::safeName(file)&&file!="manifest.json","Invalid manifest filename");
            msozip::ok(hash.size()==64&&std::all_of(hash.begin(),hash.end(),[](char c){return (c>='0'&&c<='9')||(c>='a'&&c<='f');}),"Invalid SHA-256 in manifest");
            msozip::ok((items.empty()&&file.rfind("main.",0)==0)||(!items.empty()&&file.rfind("dep-",0)==0),"Main must be first, then dependencies");
            auto folded=identity;for(auto& c:folded)if(c>='A'&&c<='Z')c=char(c+32);
            msozip::ok(seen.insert(file).second&&identities.insert(folded).second,"Duplicate manifest entry");
            items.push_back({file,hash,identity});
        }while(p<s.size()&&s[p]==',');
        lit("]}");msozip::ok(p==s.size(),"Trailing manifest data");return items;
    }
};
inline std::vector<Item> plan(msozip::Reader& reader,Display* display=nullptr){
    const auto it=std::find_if(reader.entries.begin(),reader.entries.end(),[](const auto& e){return e.name=="manifest.json";});
    msozip::ok(it!=reader.entries.end(),"Missing manifest");
    std::string raw;raw.reserve(static_cast<size_t>(it->size));
    reader.copy(*it,[&](const msozip::B& b){raw.append(reinterpret_cast<const char*>(b.data()),b.size());});
    auto items=Parser(raw).parse(display);
    msozip::ok(items.size()+1==reader.entries.size(),"Manifest/archive file count mismatch");
    for(const auto& item:items)
        msozip::ok(std::any_of(reader.entries.begin(),reader.entries.end(),[&](const auto& e){return e.name==item.file;}),"Manifest file missing from archive");
    return items;
}
}
