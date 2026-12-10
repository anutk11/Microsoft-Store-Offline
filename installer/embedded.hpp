// Included after the local-package helpers in main.cpp.
#include "manifest.hpp"
#include <sddl.h>
#include <aclapi.h>
#include <objbase.h>

struct Handle {
    HANDLE h=INVALID_HANDLE_VALUE;
    explicit Handle(HANDLE v):h(v){}
    ~Handle(){if(h!=INVALID_HANDLE_VALUE&&h!=nullptr)CloseHandle(h);}
    Handle(const Handle&)=delete;Handle& operator=(const Handle&)=delete;
};
static std::wstring finalDosPath(HANDLE h){
    std::wstring p(32768,L'\0');
    const auto n=GetFinalPathNameByHandleW(h,p.data(),static_cast<DWORD>(p.size()),FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
    require(n>4&&n<p.size(),"Cannot resolve staging path");p.resize(n);
    require(p.rfind(L"\\\\?\\",0)==0,"Non-DOS staging path");p=p.substr(4);
    require(drivePath(p),"Non-local staging path");
    require(GetDriveTypeW(p.substr(0,3).c_str())==DRIVE_FIXED,"Staging requires a fixed local drive");
    return p;
}
static void regularDirectory(HANDLE h){
    BY_HANDLE_FILE_INFORMATION i{};check_bool(GetFileInformationByHandle(h,&i));
    require((i.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)&&!(i.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT),"Unsafe staging directory");
}
struct TempStage {
    std::wstring path;
    std::vector<std::wstring> created;
    std::unique_ptr<Handle> dir,parent;
    TempStage(){
        created.reserve(128);
        wchar_t buf[32768]{};
        DWORD n=GetTempPathW(static_cast<DWORD>(std::size(buf)),buf);
        require(n>0&&n<std::size(buf),"Cannot find temporary directory");
        std::wstring root(buf,n);
        while(root.size()>3&&root.back()==L'\\')root.pop_back();
        require(drivePath(root),"Temporary path is not local");
        parent=std::make_unique<Handle>(CreateFileW(root.c_str(),FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        if(parent->h==INVALID_HANDLE_VALUE)throw_last_error();
        regularDirectory(parent->h);root=finalDosPath(parent->h);
        HANDLE token=nullptr;check_bool(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token));Handle t(token);
        DWORD bytes=0;GetTokenInformation(t.h,TokenUser,nullptr,0,&bytes);
        require(bytes>0&&bytes<65536,"Invalid token size");std::vector<unsigned char> storage(bytes);
        check_bool(GetTokenInformation(t.h,TokenUser,storage.data(),bytes,&bytes));
        LPWSTR sid=nullptr;check_bool(ConvertSidToStringSidW(reinterpret_cast<TOKEN_USER*>(storage.data())->User.Sid,&sid));
        std::unique_ptr<void,decltype(&LocalFree)> sidMem(sid,&LocalFree);
        const std::wstring sddl=L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;"+std::wstring(sid)+L")";
        PSECURITY_DESCRIPTOR sd=nullptr;
        check_bool(ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.c_str(),SDDL_REVISION_1,&sd,nullptr));
        std::unique_ptr<void,decltype(&LocalFree)> sdMem(sd,&LocalFree);
        SECURITY_ATTRIBUTES sa{sizeof(SECURITY_ATTRIBUTES),sd,FALSE};
        GUID guid{};check_hresult(CoCreateGuid(&guid));wchar_t id[40]{};
        require(StringFromGUID2(guid,id,40)>0,"GUID conversion failed");
        const auto candidate=root+(root.back()==L'\\'?L"":L"\\")+L"MSO-"+std::wstring(id+1,36);
        check_bool(CreateDirectoryW(candidate.c_str(),&sa));path=candidate;
        try{
            dir=std::make_unique<Handle>(CreateFileW(path.c_str(),FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
            if(dir->h==INVALID_HANDLE_VALUE)throw_last_error();
            regularDirectory(dir->h);require(lower(finalDosPath(dir->h))==lower(path),"Staging path changed");
        }catch(...){dir.reset();RemoveDirectoryW(path.c_str());throw;}
    }
    ~TempStage(){
        for(const auto& f:created)if(!DeleteFileW(f.c_str()))std::wcerr<<L"Warning: could not remove staged file "<<f<<L"\n";
        dir.reset();
        if(!path.empty()&&!RemoveDirectoryW(path.c_str()))std::wcerr<<L"Warning: could not remove staging directory "<<path<<L"\n";
    }
    TempStage(const TempStage&)=delete;TempStage& operator=(const TempStage&)=delete;
    template<class Notify>
    std::wstring write(msozip::Reader& reader,const msozip::Entry& entry,const std::wstring& expected,Notify notify){
        require(msozip::safeName(entry.name)&&entry.name!="manifest.json","Unsafe stage name");
        const std::wstring file=path+L"\\"+std::wstring(entry.name.begin(),entry.name.end());
        // Record the intended name before opening; remove it from our cleanup list if CREATE_NEW fails.
        created.push_back(file);
        HANDLE raw=CreateFileW(file.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
        if(raw==INVALID_HANDLE_VALUE){created.pop_back();throw_last_error();}
        Handle h(raw);
        require(lower(finalDosPath(h.h))==lower(file),"Staged file path changed");
        HashContext hash;
        reader.copy(entry,[&](const msozip::B& b){
            DWORD written=0;
            // BCrypt's input parameter is historically non-const; it does not modify the bytes.
            hash.add(const_cast<unsigned char*>(b.data()),static_cast<ULONG>(b.size()));
            check_bool(WriteFile(h.h,b.data(),static_cast<DWORD>(b.size()),&written,nullptr));
            require(written==b.size(),"Short staging write");
            notify(b.size());
        });
        require(hash.finish()==expected,"Embedded SHA-256 mismatch");
        check_bool(FlushFileBuffers(h.h));return file;
    }
};
static std::wstring selfPath(){
    std::wstring p(32768,L'\0');DWORD n=GetModuleFileNameW(nullptr,p.data(),static_cast<DWORD>(p.size()));
    require(n>0&&n<p.size(),"Cannot locate installer");p.resize(n);return p;
}
static bool hasOverlay(const std::wstring& path){
    std::ifstream in(std::filesystem::path(path),std::ios::binary);
    if(!in)return false;
    in.seekg(0,std::ios::end);if(in.tellg()<24)return false;
    in.seekg(-24,std::ios::end);char magic[8]{};in.read(magic,8);
    return bool(in)&&std::string(magic,8)=="MSOZIP01";
}
static std::wstring displayLabel(const msomanifest::Display& display){
    if(display.version==1)return {};
    const auto& bytes=display.nameUtf8;
    require(!bytes.empty()&&bytes.size()<=512,"Invalid display name length");
    const auto n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,bytes.data(),static_cast<int>(bytes.size()),nullptr,0);
    require(n>0&&n<=256,"Invalid display name UTF-8");
    std::wstring label(n,L'\0');
    require(MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,bytes.data(),static_cast<int>(bytes.size()),label.data(),n)==n,"Invalid display name UTF-8");
    for(auto c:label)require(c>=32&&!(c>=127&&c<=159)&&c!=0x061c&&c!=0x200e&&c!=0x200f&&!(c>=0x2028&&c<=0x202e)&&!(c>=0x2066&&c<=0x2069),"Unsafe display name character");
    return label;
}
static int embedded(const std::wstring& path,bool install,bool cliAllResources=false){
    DeploymentWindow verification(install&&graphical,tr(L"Checking installer packages",L"בודק את חבילות ההתקנה"),tr(L"Extracting and checking",L"חילוץ ואימות"),tr(L"Verifying package contents before installation. Please wait.",L"מתבצע אימות תוכן החבילות לפני ההתקנה. נא להמתין."));
    verification.update(0);
    msozip::Reader reader{std::filesystem::path(path)};
    msomanifest::Display display;
    auto plan=msomanifest::plan(reader,&display);
    const auto label=displayLabel(display);
    if(display.version>=2){
#if defined(_M_ARM64)
        const char* target="arm64";
#elif defined(_M_IX86)
        const char* target="x86";
#else
        const char* target="x64";
#endif
        require(display.target==target,"Installer target does not match native engine");
    }
    TempStage stage;
    msozip::U total=0;for(const auto& e:reader.entries)if(e.name!="manifest.json")total=msozip::add(total,e.size);
    ULARGE_INTEGER available{};check_bool(GetDiskFreeSpaceExW(stage.path.c_str(),&available,nullptr,nullptr));
    require(total<=available.QuadPart,"Insufficient disk space for staging");
    std::vector<std::unique_ptr<LocalFile>> files;
    std::vector<Uri> uris;
    std::vector<Identity> identities;
    std::set<std::wstring> names;
    msozip::U extracted=0;
    unsigned lastPct=101;
    for(const auto& item:plan){
        const auto it=std::find_if(reader.entries.begin(),reader.entries.end(),[&](const auto& e){return e.name==item.file;});
        const std::wstring expected(item.sha256.begin(),item.sha256.end()),name(item.identity.begin(),item.identity.end());
        const auto staged=stage.write(reader,*it,expected,[&](size_t bytes){
            extracted=msozip::add(extracted,bytes);
            const auto pct=total?static_cast<unsigned>(static_cast<long double>(extracted)*99/total):0;
            if(verification.active()){if(pct!=lastPct){lastPct=pct;verification.update(pct);}else verification.pump();}
        });
        auto file=std::make_unique<LocalFile>(staged);
        require(sha256(file->h,[&]{verification.pump();})==expected,"Staged SHA-256 mismatch");
        auto id=identity(*file);
        require(lower(id.full)==lower(name),"Embedded package identity mismatch");
        require(names.insert(lower(id.full)).second,"Duplicate embedded identity");
        std::wcout<<L"Checked "<<id.full<<L"\nPublisher: "<<id.publisher<<L"\n";
        uris.push_back(deploymentUri(file->path));identities.push_back(id);files.push_back(std::move(file));
    }
    require(validDeploymentRoles(identities),"Invalid deployment roles: main must be an application and dependencies must be standalone frameworks");
    require(!cliAllResources||isBundle(files.front()->path),"All-resource deployment requires a bundle");
    verification.update(100);verification.close();
    if(display.version>=2)std::wcout<<L"Manifest v"<<display.version<<L" target: "<<std::wstring(display.target.begin(),display.target.end())<<L"\n";
    if(display.mainKind=="store-msix")std::wcout<<L"MainKind=store-msix (metadata hint; not signature verification)\n";
    if(!install){std::wcout<<L"EMBEDDED_PREFLIGHT_PASS (hash/identity/roles only; not trust)\n";return 0;}
    if(graphical){
        const bool bundle=isBundle(files.front()->path);
        bool allResources=false;
        if(!confirmGui(identities,label,bundle?&allResources:nullptr)){std::wcout<<L"Installation cancelled.\n";return 4;}
        return deploy(uris,identities,bundle,allResources);
    }
    std::wcout<<L"\nPackage metadata is supplied by the outer unsigned installer; it is not proof of publisher trust.\n"
        L"Windows will enforce its package trust, licensing and policy checks. Install the packages listed above for this user? Type INSTALL: "<<std::flush;
    if(cliAllResources)std::wcout<<L"\nAll included bundle resources requested; additional disk space may be used. Type INSTALL to confirm: "<<std::flush;
    std::wstring answer;
    if(!std::getline(std::wcin,answer)||answer!=L"INSTALL"){std::wcout<<L"Installation cancelled.\n";return 4;}
    return deploy(uris,identities,isBundle(files.front()->path),cliAllResources);
}
