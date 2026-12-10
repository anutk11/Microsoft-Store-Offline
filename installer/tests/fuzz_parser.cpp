// Portable fuzz targets. No package deployment, Windows APIs or networking.
#include "../manifest.hpp"
#include <cstdlib>
#include <fstream>
#include <unistd.h>
#ifdef MSO_FUZZ_ARCHIVE
struct Scratch {
    std::filesystem::path dir, file;
    Scratch(){
        auto pattern=(std::filesystem::temp_directory_path()/"mso-fuzz-XXXXXX").string();
        std::vector<char> name(pattern.begin(),pattern.end());name.push_back('\0');
        if(!mkdtemp(name.data()))std::abort();
        dir=name.data();file=dir/"input.zip";
    }
    ~Scratch(){std::error_code ec;std::filesystem::remove_all(dir,ec);}
};
#endif
extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data,size_t size){
    if(size>1024*1024)return 0;
#ifdef MSO_FUZZ_ARCHIVE
    static Scratch scratch;
    {
        std::ofstream out(scratch.file,std::ios::binary|std::ios::trunc);
        out.write(reinterpret_cast<const char*>(data),static_cast<std::streamsize>(size));
        out.close();if(!out)std::abort();
    }
    try{
        msozip::Reader reader(scratch.file);
        reader.verify();
        // Successful structural validation is distinct from manifest validity.
        msomanifest::Display display;
        auto plan=msomanifest::plan(reader,&display);
        if(plan.empty()||plan.size()+1!=reader.entries.size()||plan.size()>128)std::abort();
    }catch(const std::runtime_error&){/* malformed input: expected rejection */}
#else
    std::string raw(reinterpret_cast<const char*>(data),size);
    try{
        msomanifest::Display display;
        const auto plan=msomanifest::Parser(raw).parse(&display);
        if(plan.empty()||plan.size()>128||(display.version!=1&&display.version!=2&&display.version!=3))std::abort();
        if(display.version>=2&&(display.nameUtf8.empty()||display.nameUtf8.size()>512||
           (display.target!="x64"&&display.target!="x86"&&display.target!="arm64")))std::abort();
        if((display.version==3&&display.mainKind!="store-msix")||(display.version<3&&!display.mainKind.empty()))std::abort();
    }catch(const std::runtime_error&){/* malformed input: expected rejection */}
#endif
    return 0;
}
