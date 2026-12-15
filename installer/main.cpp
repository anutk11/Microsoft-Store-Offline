// Native local-package proof of concept. No network requests or shell execution.
#include <windows.h>
#include <commctrl.h>
#include <shellapi.h>
#include <io.h>
#include <fcntl.h>
#include <cstdio>
#include <functional>
#include <atomic>
#include <bcrypt.h>
#include <shlwapi.h>
#include <appxpackaging.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.ApplicationModel.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Management.Deployment.h>
#include <array>
#include <iostream>
#include <memory>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>
#include <cwctype>
#include <iterator>
#include "archive.hpp"

using namespace winrt;
using namespace Windows::Foundation;
using namespace Windows::Management::Deployment;

static void require(bool ok, const char* msg) { if (!ok) throw std::runtime_error(msg); }
static void nt(NTSTATUS s) { if (s < 0) throw std::runtime_error("BCrypt operation failed"); }
static std::wstring lower(std::wstring s) {
    for(auto& c:s) if(c>=L'A'&&c<=L'Z') c=static_cast<wchar_t>(c+32);
    return s;
}
static bool hashValid(const std::wstring& s) {
    if(s.size()!=64) return false;
    for(wchar_t c:lower(s)) if(!((c>=L'0'&&c<=L'9')||(c>=L'a'&&c<=L'f'))) return false;
    return true;
}
static bool drivePath(const std::wstring& s) {
    return s.size()>3 && ((s[0]>=L'A'&&s[0]<=L'Z')||(s[0]>=L'a'&&s[0]<=L'z')) &&
           s[1]==L':' && s[2]==L'\\' && s.find(L':',2)==std::wstring::npos;
}
static bool isBundle(const std::wstring& p) {
    auto ext=lower(p.substr(p.find_last_of(L'.')==std::wstring::npos?p.size():p.find_last_of(L'.')));
    return ext==L".appxbundle"||ext==L".msixbundle";
}
static bool packagePath(const std::wstring& p) {
    auto ext=lower(p.substr(p.find_last_of(L'.')==std::wstring::npos?p.size():p.find_last_of(L'.')));
    return ext==L".appx"||ext==L".msix"||isBundle(p);
}
static std::wstring fileUri(const std::wstring& p) {
    require(drivePath(p),"Not a local absolute path");
    // Windows.Foundation.Uri uses the system code page for percent decoding
    // of local file paths. Preserve native UTF-16 rather than UTF-8 escaping.
    constexpr wchar_t hex[]=L"0123456789ABCDEF";
    std::wstring out=L"file:///";
    for(size_t i=0;i<p.size();++i) {
        const wchar_t c=p[i];
        require(c>=32,"Control character in package path");
        if(c==L'\\')out+=L'/';
        else if(c>=128||(i==1&&c==L':')||(c>=L'a'&&c<=L'z')||(c>=L'A'&&c<=L'Z')||(c>=L'0'&&c<=L'9')||c==L'-'||c==L'_'||c==L'.'||c==L'~')out+=c;
        else{out+=L'%';out+=hex[(c>>4)&15];out+=hex[c&15];}
    }
    return out;
}
struct LocalFile {
    HANDLE h=INVALID_HANDLE_VALUE;
    std::wstring path;
    explicit LocalFile(const std::wstring& input) {
        require(drivePath(input)&&packagePath(input),"Use an absolute local APPX/MSIX path (encrypted packages rejected)");
        // Reject remote drives and device paths before opening.
        const auto root=input.substr(0,3);
        const auto drive=GetDriveTypeW(root.c_str());
        require(drive==DRIVE_FIXED||drive==DRIVE_REMOVABLE,"Only local fixed/removable drives supported");
        HANDLE opened=CreateFileW(input.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr);
        if(opened==INVALID_HANDLE_VALUE) throw_last_error();
        try {
            BY_HANDLE_FILE_INFORMATION info{};
            check_bool(GetFileInformationByHandle(opened,&info));
            require(!(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))&&GetFileType(opened)==FILE_TYPE_DISK,"Not a regular file");
            std::wstring finalPath(32768,L'\0');
            DWORD n=GetFinalPathNameByHandleW(opened,finalPath.data(),static_cast<DWORD>(finalPath.size()),FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
            require(n>4&&n<finalPath.size(),"Cannot resolve local file path");
            finalPath.resize(n);
            require(finalPath.rfind(L"\\\\?\\",0)==0,"Unexpected path namespace");
            path=finalPath.substr(4);
            require(drivePath(path)&&packagePath(path),"Resolved path is not a local package");
            auto finalDrive=GetDriveTypeW(path.substr(0,3).c_str());
            require(finalDrive==DRIVE_FIXED||finalDrive==DRIVE_REMOVABLE,"Resolved path is not on a local drive");
            h=opened;
        } catch(...) {CloseHandle(opened);throw;}
    }
    LocalFile(const LocalFile&)=delete;
    LocalFile& operator=(const LocalFile&)=delete;
    ~LocalFile(){if(h!=INVALID_HANDLE_VALUE)CloseHandle(h);}
};
struct HashContext {
    BCRYPT_ALG_HANDLE alg{};
    BCRYPT_HASH_HANDLE hash{};
    std::vector<unsigned char> object;
    HashContext() {
        try {
            nt(BCryptOpenAlgorithmProvider(&alg,BCRYPT_SHA256_ALGORITHM,nullptr,0));
            DWORD n=0,got=0;
            nt(BCryptGetProperty(alg,BCRYPT_OBJECT_LENGTH,reinterpret_cast<PUCHAR>(&n),sizeof(n),&got,0));
            require(got==sizeof(n)&&n>0&&n<1024*1024,"Unexpected hash object length");
            object.resize(n);
            nt(BCryptCreateHash(alg,&hash,object.data(),n,nullptr,0,0));
        } catch(...) {if(hash)BCryptDestroyHash(hash);if(alg)BCryptCloseAlgorithmProvider(alg,0);throw;}
    }
    ~HashContext(){if(hash)BCryptDestroyHash(hash);if(alg)BCryptCloseAlgorithmProvider(alg,0);}
    void add(unsigned char* p,ULONG n){nt(BCryptHashData(hash,p,n,0));}
    std::wstring finish(){
        std::array<unsigned char,32> digest{};
        nt(BCryptFinishHash(hash,digest.data(),static_cast<ULONG>(digest.size()),0));
        constexpr wchar_t hex[]=L"0123456789abcdef";
        std::wstring out;
        for(auto b:digest){out+=hex[b>>4];out+=hex[b&15];}
        return out;
    }
};
static std::wstring sha256(HANDLE h,const std::function<void()>& pump={}) {
    LARGE_INTEGER zero{};
    check_bool(SetFilePointerEx(h,zero,nullptr,FILE_BEGIN));
    HashContext hash;
    std::vector<unsigned char> buf(1024*1024);
    DWORD n=0;
    for(;;){check_bool(ReadFile(h,buf.data(),static_cast<DWORD>(buf.size()),&n,nullptr));if(!n)break;hash.add(buf.data(),n);if(pump)pump();}
    return hash.finish();
}
static std::wstring takeString(LPWSTR p){
    std::unique_ptr<wchar_t,decltype(&CoTaskMemFree)> holder(p,&CoTaskMemFree);
    require(p!=nullptr,"Missing manifest string");
    return p;
}
struct Identity {std::wstring full,publisher;bool framework=false;bool resource=false;};
static Identity identity(const LocalFile& file){
    com_ptr<IStream> stream;
    check_hresult(SHCreateStreamOnFileEx(file.path.c_str(),STGM_READ|STGM_SHARE_DENY_WRITE,0,FALSE,nullptr,stream.put()));
    com_ptr<IAppxManifestPackageId> id;
    BOOL framework=FALSE,resource=FALSE;
    if(isBundle(file.path)){
        auto factory=create_instance<IAppxBundleFactory>(__uuidof(AppxBundleFactory));
        com_ptr<IAppxBundleReader> reader;
        check_hresult(factory->CreateBundleReader(stream.get(),reader.put()));
        com_ptr<IAppxBundleManifestReader> manifest;
        check_hresult(reader->GetManifest(manifest.put()));
        check_hresult(manifest->GetPackageId(id.put()));
    }else{
        auto factory=create_instance<IAppxFactory>(__uuidof(AppxFactory));
        com_ptr<IAppxPackageReader> reader;
        check_hresult(factory->CreatePackageReader(stream.get(),reader.put()));
        com_ptr<IAppxManifestReader> manifest;
        check_hresult(reader->GetManifest(manifest.put()));
        check_hresult(manifest->GetPackageId(id.put()));
        com_ptr<IAppxManifestProperties> properties;
        check_hresult(manifest->GetProperties(properties.put()));
        // Both flags are optional. The Windows SDK documents E_INVALIDARG
        // with FALSE for a valid property absent from the manifest.
        const auto readFlag=[&](const wchar_t* key){
            BOOL value=FALSE;
            const auto hr=properties->GetBoolValue(key,&value);
            if(hr==E_INVALIDARG)return FALSE;
            check_hresult(hr);return value;
        };
        framework=readFlag(L"Framework");
        resource=readFlag(L"ResourcePackage");
    }
    LPWSTR full=nullptr,publisher=nullptr;
    check_hresult(id->GetPackageFullName(&full));
    auto name=takeString(full);
    check_hresult(id->GetPublisher(&publisher));
    return {name,takeString(publisher),framework!=FALSE,resource!=FALSE};
}
static bool uriMatchesPath(const Uri& uri,const std::wstring& path){
    if(uri.SchemeName()!=L"file"||!uri.Host().empty()||!uri.Query().empty()||!uri.Fragment().empty())return false;
    // Compare using the WinRT parser's own path component, not the separate
    // legacy Shell URL decoder, whose Unicode escaping can differ.
    auto decoded=std::wstring(Uri::UnescapeComponent(uri.Path()));
    if(decoded.size()>3&&decoded[0]==L'/'&&decoded[2]==L':')decoded.erase(0,1);
    for(auto& c:decoded)if(c==L'/')c=L'\\';
    return CompareStringOrdinal(path.c_str(),-1,decoded.c_str(),-1,TRUE)==CSTR_EQUAL;
}
static Uri deploymentUri(const std::wstring& path){
    require(drivePath(path),"Not a local absolute path");
    // Prefer the Windows path constructor; verify the exact file path.
    try{
        Uri native{path};
        if(uriMatchesPath(native,path))return native;
    }catch(hresult_error const&){}
    Uri explicitUri{fileUri(path)};
    require(uriMatchesPath(explicitUri,path),"Deployment URI path round-trip mismatch");
    return explicitUri;
}
struct FrameworkKey {
    std::wstring family,arch;
    std::array<unsigned,4> version{};
};
static bool frameworkKey(const std::wstring& full,FrameworkKey& key){
    std::array<std::wstring,5> fields;
    size_t start=0;
    for(size_t i=0;i<fields.size();++i){
        const auto end=full.find(L'_',start);
        if((i<4&&end==std::wstring::npos)||(i==4&&end!=std::wstring::npos))return false;
        fields[i]=full.substr(start,end==std::wstring::npos?end:end-start);
        if(end!=std::wstring::npos)start=end+1;
    }
    if(fields[0].empty()||fields[4].empty()||!fields[3].empty())return false;
    if(fields[2]!=L"x64"&&fields[2]!=L"x86"&&fields[2]!=L"arm64"&&fields[2]!=L"arm"&&fields[2]!=L"neutral")return false;
    key.family=lower(fields[0]+L"_"+fields[4]);key.arch=fields[2];
    start=0;
    for(size_t i=0;i<4;++i){
        const auto end=fields[1].find(L'.',start);
        if((i<3&&end==std::wstring::npos)||(i==3&&end!=std::wstring::npos))return false;
        const auto part=fields[1].substr(start,end==std::wstring::npos?end:end-start);
        if(part.empty()||part.size()>5)return false;
        unsigned n=0;
        for(const auto c:part){if(c<L'0'||c>L'9')return false;n=n*10+static_cast<unsigned>(c-L'0');}
        if(n>65535)return false;
        key.version[i]=n;
        if(end!=std::wstring::npos)start=end+1;
    }
    return true;
}
static bool frameworkCovers(const FrameworkKey& wanted,const FrameworkKey& installed){
    return wanted.family==installed.family&&wanted.arch==installed.arch&&installed.version>=wanted.version;
}
static bool existingFramework(const PackageManager& manager,const Identity& identity){
    FrameworkKey wanted;
    if(!identity.framework||identity.resource||!frameworkKey(identity.full,wanted))return false;
    try{
        for(const auto& package:manager.FindPackagesForUser(L"",wanted.family)){
            if(!package.IsFramework()||package.IsResourcePackage()||!package.Status().VerifyIsOK())continue;
            const auto id=package.Id();
            FrameworkKey installed;
            if(std::wstring(id.Publisher())!=identity.publisher||!frameworkKey(std::wstring(id.FullName()),installed)||!frameworkCovers(wanted,installed))continue;
            std::wcout<<L"Already available: "<<id.FullName().c_str()<<L" (skip redundant framework deployment)\n";
            return true;
        }
    }catch(hresult_error const& e){
        std::wcerr<<L"Framework query unavailable (0x"<<std::hex<<static_cast<uint32_t>(e.code().value)<<std::dec<<L"); keeping bundled dependency.\n";
    }
    return false;
}
// The deployment callback only updates an atomic percentage. All HWND
// operations remain on the owning thread; no GUI calls from WinRT workers.
static bool graphical=false;
static bool hebrewUi=false;
static const wchar_t* tr(const wchar_t* en,const wchar_t* he){return hebrewUi?he:en;}
static std::wstring deploymentDiagnostic;
static unsigned boundedProgress(unsigned value){return value>100?100:value;}
class DeploymentWindow {
    HWND window=nullptr,bar=nullptr,status=nullptr,label=nullptr,note=nullptr;
    HFONT scaledFont=nullptr;
    std::wstring phaseName;
    void layout(UINT dpi){
        if(!dpi)dpi=96;
        const auto scale=[dpi](int n){return MulDiv(n,static_cast<int>(dpi),96);};
        if(!label||!status||!bar||!note)return;
        auto font=CreateFontW(-MulDiv(10,static_cast<int>(dpi),72),0,0,0,FW_NORMAL,FALSE,FALSE,FALSE,DEFAULT_CHARSET,OUT_DEFAULT_PRECIS,CLIP_DEFAULT_PRECIS,CLEARTYPE_QUALITY,DEFAULT_PITCH|FF_DONTCARE,L"Segoe UI");
        const auto useFont=font?reinterpret_cast<HGDIOBJ>(font):GetStockObject(DEFAULT_GUI_FONT);
        MoveWindow(label,scale(24),scale(24),scale(452),scale(28),TRUE);
        MoveWindow(status,scale(24),scale(60),scale(452),scale(28),TRUE);
        MoveWindow(bar,scale(24),scale(95),scale(452),scale(22),TRUE);
        MoveWindow(note,scale(24),scale(132),scale(452),scale(65),TRUE);
        for(auto child:{label,status,note})SendMessageW(child,WM_SETFONT,reinterpret_cast<WPARAM>(useFont),TRUE);
        if(scaledFont)DeleteObject(scaledFont);
        scaledFont=font;
    }
    static LRESULT CALLBACK proc(HWND hwnd,UINT msg,WPARAM w,LPARAM l){
        if(msg==WM_NCCREATE){
            auto create=reinterpret_cast<CREATESTRUCTW*>(l);
            SetWindowLongPtrW(hwnd,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(create->lpCreateParams));
        }
        auto self=reinterpret_cast<DeploymentWindow*>(GetWindowLongPtrW(hwnd,GWLP_USERDATA));
        if(msg==WM_DPICHANGED&&self){
            const auto rect=reinterpret_cast<const RECT*>(l);
            SetWindowPos(hwnd,nullptr,rect->left,rect->top,rect->right-rect->left,rect->bottom-rect->top,SWP_NOZORDER|SWP_NOACTIVATE);
            self->layout(HIWORD(w));return 0;
        }
        if(msg==WM_NCDESTROY)SetWindowLongPtrW(hwnd,GWLP_USERDATA,0);
        if(msg==WM_CLOSE)return 0; // Never interrupt Windows deployment by closing this window.
        return DefWindowProcW(hwnd,msg,w,l);
    }
public:
    explicit DeploymentWindow(bool enabled,const wchar_t* heading=nullptr,const wchar_t* phase=nullptr,const wchar_t* explanation=nullptr):phaseName(phase?phase:tr(L"Windows deployment",L"התקנת Windows")){
        if(!enabled)return;
        if(!heading)heading=tr(L"Installing application",L"מתקין את האפליקציה");
        if(!explanation)explanation=tr(L"Please keep this window open. Windows is applying the package.",L"נא להשאיר את החלון פתוח. Windows מתקין את החבילה.");
        INITCOMMONCONTROLSEX init{sizeof(init),ICC_PROGRESS_CLASS};
        if(!InitCommonControlsEx(&init))return;
        const auto instance=GetModuleHandleW(nullptr);
        WNDCLASSW wc{};wc.lpfnWndProc=proc;wc.hInstance=instance;
        wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);wc.hbrBackground=reinterpret_cast<HBRUSH>(COLOR_WINDOW+1);
        wc.lpszClassName=L"MSODeploymentProgress";
        wc.hIcon=LoadIconW(instance,MAKEINTRESOURCEW(1));
        if(!RegisterClassW(&wc)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)return;
        // Initial size uses system DPI; after creation use actual monitor DPI.
        const UINT dpi=GetDpiForSystem();
        const auto scale=[dpi](int n){return MulDiv(n,static_cast<int>(dpi?dpi:96),96);};
        RECT bounds{0,0,scale(500),scale(210)};
        constexpr DWORD style=WS_OVERLAPPED|WS_CAPTION|WS_SYSMENU;
        if(!AdjustWindowRectExForDpi(&bounds,style,FALSE,WS_EX_DLGMODALFRAME,dpi?dpi:96))return;
        window=CreateWindowExW(WS_EX_DLGMODALFRAME,wc.lpszClassName,L"StorePack Offline",
            style,CW_USEDEFAULT,CW_USEDEFAULT,bounds.right-bounds.left,bounds.bottom-bounds.top,
            nullptr,nullptr,instance,this);
        if(!window)return;
        if(auto menu=GetSystemMenu(window,FALSE))EnableMenuItem(menu,SC_CLOSE,MF_BYCOMMAND|MF_GRAYED);
        const DWORD align=hebrewUi?SS_RIGHT:SS_LEFT;
        label=CreateWindowExW(0,L"STATIC",heading,WS_CHILD|WS_VISIBLE|align,
            scale(24),scale(24),scale(452),scale(28),window,nullptr,instance,nullptr);
        status=CreateWindowExW(0,L"STATIC",tr(L"Preparing...",L"מכין..."),WS_CHILD|WS_VISIBLE|align,
            scale(24),scale(60),scale(452),scale(28),window,nullptr,instance,nullptr);
        bar=CreateWindowExW(0,PROGRESS_CLASSW,L"",WS_CHILD|WS_VISIBLE|PBS_SMOOTH,
            scale(24),scale(95),scale(452),scale(22),window,nullptr,instance,nullptr);
        note=CreateWindowExW(0,L"STATIC",explanation,
            WS_CHILD|WS_VISIBLE|align,scale(24),scale(132),scale(452),scale(65),window,nullptr,instance,nullptr);
        if(!label||!status||!bar||!note){DestroyWindow(window);window=nullptr;return;}
        const UINT actual=GetDpiForWindow(window);
        if(actual&&actual!=dpi){
            RECT adjusted{0,0,MulDiv(500,static_cast<int>(actual),96),MulDiv(210,static_cast<int>(actual),96)};
            if(AdjustWindowRectExForDpi(&adjusted,style,FALSE,WS_EX_DLGMODALFRAME,actual))
                SetWindowPos(window,nullptr,0,0,adjusted.right-adjusted.left,adjusted.bottom-adjusted.top,SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE);
        }
        layout(actual?actual:dpi);
        SendMessageW(bar,PBM_SETRANGE32,0,100);
        ShowWindow(window,SW_SHOWNORMAL);UpdateWindow(window);
    }
    DeploymentWindow(const DeploymentWindow&)=delete;
    DeploymentWindow& operator=(const DeploymentWindow&)=delete;
    ~DeploymentWindow(){close();}
    bool active()const{return window!=nullptr;}
    void close(){if(window){DestroyWindow(window);window=nullptr;bar=nullptr;status=nullptr;}if(scaledFont){DeleteObject(scaledFont);scaledFont=nullptr;}}
    void pump(){
        if(!window)return;
        MSG msg{};
        while(PeekMessageW(&msg,window,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}
    }
    void update(unsigned value){
        if(!window)return;
        const auto pct=boundedProgress(value);
        const auto text=phaseName+L": "+std::to_wstring(pct)+L"%";
        SetWindowTextW(status,text.c_str());
        SendMessageW(bar,PBM_SETPOS,pct,0);
        pump();
    }
};
static bool validDeploymentRoles(const std::vector<Identity>& identities){
    if(identities.empty()||identities.front().framework||identities.front().resource)return false;
    return std::all_of(identities.begin()+1,identities.end(),[](const Identity& id){return id.framework&&!id.resource;});
}
static DeploymentOptions resourceOptions(bool bundle,bool all){
    return bundle&&all?DeploymentOptions::InstallAllResources:DeploymentOptions::None;
}
// Read-only post-deployment diagnosis; the unsigned archive hint is not proof.
using Windows::ApplicationModel::PackageSignatureKind;
static std::optional<PackageSignatureKind> installedSignature;
template<class Query> static std::optional<PackageSignatureKind> bestEffortSignature(Query&& query) noexcept {
    try{return query();}catch(...){return std::nullopt;}
}
static std::optional<PackageSignatureKind> queryMainSignature(const PackageManager& manager,const Identity& wanted,bool bundle) noexcept {
    return bestEffortSignature([&]()->std::optional<PackageSignatureKind>{
        try{
            const auto exact=manager.FindPackageForUser(L"",wanted.full);
            if(exact&&lower(std::wstring(exact.Id().FullName()))==lower(wanted.full))return exact.SignatureKind();
        }catch(...){}
        if(!bundle)return std::nullopt;
        // A bundle can register its selected app rather than its neutral ID.
        // Only a unique current-user app in the exact family is accepted.
        const auto first=wanted.full.find(L'_'),last=wanted.full.rfind(L'_');
        if(first==std::wstring::npos||last==first)return std::nullopt;
        const auto family=wanted.full.substr(0,first)+wanted.full.substr(last);
        std::optional<PackageSignatureKind> kind;
        unsigned matches=0;
        for(const auto& package:manager.FindPackagesForUser(L"",family)){
            if(package.IsFramework()||package.IsResourcePackage()||package.IsBundle())continue;
            const auto id=package.Id();
            if(lower(std::wstring(id.FamilyName()))!=lower(family)||std::wstring(id.Publisher())!=wanted.publisher)continue;
            if(++matches!=1)return std::nullopt;
            kind=package.SignatureKind();
        }
        return kind;
    });
}
static const wchar_t* signatureName(std::optional<PackageSignatureKind> kind) noexcept {
    if(!kind)return L"Unknown";
    switch(*kind){
    case PackageSignatureKind::None:return L"None";
    case PackageSignatureKind::Store:return L"Store";
    case PackageSignatureKind::Developer:return L"Developer";
    case PackageSignatureKind::Enterprise:return L"Enterprise";
    case PackageSignatureKind::System:return L"System";
    default:return L"Unknown";
    }
}
static constexpr wchar_t storeLicenseCli[]=L"Note: First launch of this Store-signed app on machines without a cached/OEM Store license may require brief online reactive licensing (ClipSVC).";
static constexpr wchar_t storeLicenseCliHe[]=L"הערה: הפעלה ראשונה של אפליקציית Store חתומה עשויה לדרוש חיבור לרשת לבדיקת רישיון בהיעדר רישיון מקומי או OEM (ClipSVC).";
static const wchar_t* storeLicenseGui(){
    return tr(L"If the app does not open the first time, connect this PC to the internet briefly and open it again. Windows checks its license then.",
        L"אם האפליקציה לא נפתחת בפעם הראשונה, חברו את המחשב לאינטרנט לרגע ופתחו אותה שוב. Windows בודק אז את הרישיון.");
}
static int deploy(const std::vector<Uri>& uris,const std::vector<Identity>& identities,bool bundle=false,bool allResources=false){
    require(!uris.empty()&&uris.size()==identities.size(),"Deployment identity count mismatch");
    require(validDeploymentRoles(identities),"Invalid deployment roles: main must be an application and dependencies must be standalone frameworks");
    PackageManager manager;
    std::vector<Uri> deps;
    for(size_t i=1;i<uris.size();++i){
        if(!existingFramework(manager,identities[i]))deps.push_back(uris[i]);
    }
    const size_t submitCount=deps.size()+1;
    auto dependencies=single_threaded_vector<Uri>(std::move(deps));
    std::wcout<<L"Installing for the current user using Windows deployment services...\n";
    std::wcout<<L"Submitting "<<submitCount<<L" verified local package paths.\n"<<std::flush;
    DeploymentWindow progressWindow(graphical);
    auto progress=std::make_shared<std::atomic<unsigned>>(0);
    const auto options=resourceOptions(bundle,allResources);
    if(options==DeploymentOptions::InstallAllResources)std::wcout<<L"Installing all included bundle resources.\n";
    auto operation=manager.AddPackageAsync(uris.front(),dependencies,options);
    operation.Progress([progress](auto const&,DeploymentProgress const& p){
        progress->store(boundedProgress(p.percentage),std::memory_order_relaxed);
        std::wcout<<L"Deployment progress: "<<p.percentage<<L"%\n"<<std::flush;
    });
    if(progressWindow.active()){
        while(operation.Status()==AsyncStatus::Started){
            progressWindow.update(progress->load(std::memory_order_relaxed));
            Sleep(100); // Bounded UI polling; unrelated console messages cannot cause a busy loop.
        }
        progressWindow.update(progress->load(std::memory_order_relaxed));
    }
    DeploymentResult result{nullptr};
    try{result=operation.get();}
    catch(hresult_error const&){
        // The failed operation may still expose deployment details.
        try{
            auto detail=operation.GetResults();
            if(detail){
                deploymentDiagnostic=L"Activity: "+std::wstring(to_hstring(detail.ActivityId()))+L"\n"+detail.ErrorText().c_str();
                std::wcerr<<deploymentDiagnostic<<L"\n";
            }
        }catch(...){}
        throw;
    }
    std::wcout<<L"Deployment activity: "<<to_hstring(result.ActivityId()).c_str()<<L"\n";
    const auto error=result.ExtendedErrorCode();
    if(error.value<0){
        deploymentDiagnostic=L"Activity: "+std::wstring(to_hstring(result.ActivityId()))+L"\n"+result.ErrorText().c_str();
        std::wcerr<<L"Deployment error 0x"<<std::hex<<static_cast<uint32_t>(error.value)<<L": "<<result.ErrorText().c_str()<<L"\n";
    }
    if(static_cast<uint32_t>(error.value)==0x80073D02u)
        std::wcerr<<L"Packages are in use. Close the listed applications normally, or restart Windows and retry. No processes were forcibly closed.\n";
    check_hresult(error);
    std::wcout<<L"INSTALL_SUCCESS\n";
    installedSignature=queryMainSignature(manager,identities.front(),bundle);
    try{
        std::wcout<<L"SignatureKind="<<signatureName(installedSignature)<<L"\n";
        if(installedSignature==PackageSignatureKind::Store)std::wcout<<storeLicenseCli<<L"\n"<<storeLicenseCliHe<<L"\n";
    }catch(...){} // Diagnostic output must not change the success result.
    return 0;
}
static constexpr wchar_t installerTitle[]=L"StorePack Offline";
static std::wstring friendlyError(uint32_t code){
    switch(code){
    case 0xD0000272u:return tr(L"During first launch after successful Store deployment, this can indicate an activation/licensing check requiring internet when no cached/OEM entitlement exists. Check the Store/Operational event log; this code alone does not prove installation failure or a licensing cause.",L"בהפעלה ראשונה לאחר התקנת Store מוצלחת, קוד זה עשוי להצביע על בדיקת רישיון הדורשת אינטרנט בהיעדר רישיון מקומי/OEM. בדקו את יומן Store/Operational; הקוד לבדו אינו מוכיח כשל התקנה או רישוי.");
    case 0x800704CFu:return tr(L"Windows cannot reach the network. If installation succeeded and this occurs during first launch of a Store-signed app, an online license check may be needed without a cached/OEM entitlement. Check the event log and network; do not disable licensing or security.",L"Windows אינו מצליח להגיע לרשת. אם ההתקנה הצליחה והקוד מופיע בהפעלה ראשונה של אפליקציה חתומת Store, ייתכן שנדרשת בדיקת רישיון מקוונת בהיעדר רישיון מקומי/OEM. בדקו את היומן והרשת; אין לבטל רישוי או אבטחה.");
    case 0x80073D02u:return tr(L"Close the applications using these packages normally, then retry. No processes were forcibly closed.",L"יש לסגור את האפליקציות המשתמשות בחבילות ולנסות שוב. לא בוצעה סגירה כפויה.");
    case 0x80073D06u:return tr(L"A newer version is already installed. Keep the newer version; no downgrade or removal was attempted.",L"כבר מותקנת גרסה חדשה יותר. מומלץ להשאיר אותה; לא בוצע ניסיון להסרה או לשנמוך.");
    case 0x80073CF3u:return tr(L"Windows reported a dependency, conflict, or compatibility problem. Check the package versions and target architecture.",L"Windows דיווח על בעיית תלות, התנגשות או תאימות. יש לבדוק את גרסאות החבילות ואת ארכיטקטורת היעד.");
    case 0x80070070u:return tr(L"Free some disk space and try again.",L"יש לפנות מקום בדיסק ולנסות שוב.");
    case 0x80070005u:return tr(L"Windows denied access. Check the package source and system policy. Do not disable security protections.",L"Windows דחה את הגישה. יש לבדוק את מקור החבילה ואת מדיניות המערכת. אין לבטל הגנות אבטחה.");
    default:return tr(L"See the technical details. Windows trust and policy checks have not been bypassed.",L"יש לעיין בפרטים הטכניים. בדיקות האמון והמדיניות של Windows לא נעקפו.");
    }
}
static HRESULT showTask(const wchar_t* heading,const std::wstring& body,const std::wstring& details,bool consent,bool error,int& result,BOOL* allResources=nullptr){
    TASKDIALOG_BUTTON buttons[]={{IDYES,tr(L"Install",L"התקנה")},{IDCANCEL,tr(L"Cancel",L"ביטול")},{IDOK,tr(L"Close",L"סגירה")}};
    TASKDIALOGCONFIG config{};
    config.cbSize=sizeof(config);
    config.hInstance=GetModuleHandleW(nullptr);
    config.dwFlags=static_cast<TASKDIALOG_FLAGS>(TDF_ALLOW_DIALOG_CANCELLATION|TDF_SIZE_TO_CONTENT|(hebrewUi?TDF_RTL_LAYOUT:0));
    config.pszWindowTitle=installerTitle;
    config.pszMainIcon=error?TD_ERROR_ICON:MAKEINTRESOURCEW(1);
    config.pszMainInstruction=heading;
    config.pszContent=body.c_str();
    config.cButtons=consent?2u:1u;config.pButtons=consent?buttons:buttons+2;
    config.nDefaultButton=consent?IDCANCEL:IDOK;
    if(consent&&allResources){
        *allResources=FALSE;
        config.pszVerificationText=tr(L"Install all languages and display resources included in this bundle (uses more disk space)",L"התקנת כל השפות ומשאבי התצוגה הכלולים בחבילה (דורש יותר מקום בדיסק)");
    }
    if(!details.empty()){
        config.pszExpandedInformation=details.c_str();
        config.pszExpandedControlText=tr(L"Show technical details",L"הצגת פרטים טכניים");
        config.pszCollapsedControlText=tr(L"Hide technical details",L"הסתרת פרטים טכניים");
    }
    return TaskDialogIndirect(&config,&result,nullptr,allResources);
}
static std::wstring shortIdentity(const std::wstring& full){
    const auto first=full.find(L'_');
    if(first==std::wstring::npos)return full;
    const auto second=full.find(L'_',first+1);
    return full.substr(0,first)+L" "+full.substr(first+1,second==std::wstring::npos?second:second-first-1);
}
// Only a plain leading "CN=name," form is shortened; anything else is shown whole.
static std::wstring shortPublisher(const std::wstring& publisher){
    if(publisher.rfind(L"CN=",0)!=0||publisher.find(L'"')!=std::wstring::npos||publisher.find(L'\\')!=std::wstring::npos)return publisher;
    const auto comma=publisher.find(L',');
    const auto name=publisher.substr(3,comma==std::wstring::npos?comma:comma-3);
    return name.empty()?publisher:name;
}
static bool confirmGui(const std::vector<Identity>& ids,const std::wstring& label={},bool* allResources=nullptr){
    require(!ids.empty(),"No main package");
    std::wstring body;
    // The label comes from the unsigned outer file. Always show the package
    // identity and manifest publisher next to it, never the label alone.
    if(!label.empty())body=std::wstring(tr(L"App (name as written in this file): ",L"אפליקציה (השם כפי שנכתב בקובץ): "))+label+L"\n";
    body+=std::wstring(tr(L"Identity and version: ",L"מזהה וגרסה: "))+shortIdentity(ids.front().full)+L"\n"+
        tr(L"Publisher: ",L"מפרסם: ")+shortPublisher(ids.front().publisher)+L"\n"+
        tr(L"Support components included: ",L"רכיבי עזר כלולים: ")+std::to_wstring(ids.size()-1)+L"\n\n"+
        tr(L"This installer was prepared on a personal PC, so it is not signed. Continue only if you know who prepared it. Windows will check the signature of the app itself during installation.",
           L"קובץ ההתקנה הוכן במחשב אישי ולכן אינו חתום. המשיכו רק אם אתם יודעים מי הכין אותו. Windows יבדוק את החתימה של האפליקציה עצמה בזמן ההתקנה.");
    std::wstring details=std::wstring(tr(L"Publisher (manifest): ",L"מפרסם (מניפסט): "))+ids.front().publisher.substr(0,1024)+L"\n\n";
    for(const auto& id:ids){if(details.size()+id.full.size()+2>8192){details+=L"...";break;}details+=id.full+L"\n";}
    int result=IDCANCEL;
    const auto heading=tr(L"Install this app?",L"להתקין את האפליקציה?");
    BOOL selected=FALSE;
    if(allResources)*allResources=false;
    if(SUCCEEDED(showTask(heading,body,details,true,false,result,allResources?&selected:nullptr))){
        if(allResources)*allResources=result==IDYES&&selected!=FALSE;
        return result==IDYES;
    }
    return MessageBoxW(nullptr,body.c_str(),heading,MB_ICONQUESTION|MB_YESNO|MB_DEFBUTTON2|(hebrewUi?(MB_RTLREADING|MB_RIGHT):0))==IDYES;
}
static void showOutcome(int code,uint32_t hr,const std::wstring& detail){
    const bool error=code!=0;
    const auto heading=error?tr(L"Installation did not complete",L"ההתקנה לא הושלמה"):tr(L"Installation completed",L"ההתקנה הושלמה");
    std::wstring body=error?friendlyError(hr):tr(L"The app is now in the Start menu.",L"האפליקציה נמצאת עכשיו בתפריט ההתחלה.");
    if(!error&&installedSignature==PackageSignatureKind::Store)body+=std::wstring(L"\n\n")+storeLicenseGui();
    auto diagnostic=detail+L"\n"+deploymentDiagnostic;
    if(diagnostic.size()>8192)diagnostic.resize(8192);
    int result=IDOK;
    if(FAILED(showTask(heading,body,error?diagnostic:std::wstring{},false,error,result))){
        auto message=body+(error?L"\n\n"+diagnostic:std::wstring{});
        MessageBoxW(nullptr,message.c_str(),heading,MB_OK|(error?MB_ICONERROR:MB_ICONINFORMATION)|(hebrewUi?(MB_RTLREADING|MB_RIGHT):0));
    }
}
#include "embedded.hpp"
#ifdef MSO_ENABLE_SELF_TEST
static void selfTest(){
    require(resourceOptions(true,true)==DeploymentOptions::InstallAllResources,"Bundle resource option");
    require(resourceOptions(false,true)==DeploymentOptions::None&&resourceOptions(true,false)==DeploymentOptions::None,"Resource option must be explicitly selected for bundle");
    const bool originalLanguage=hebrewUi;
    hebrewUi=false;require(friendlyError(0x80073D02u).find(L"Close the applications")!=std::wstring::npos,"English error translation");
    require(friendlyError(0x80073D06u).find(L"newer version")!=std::wstring::npos,"English newer-version translation");
    hebrewUi=true;require(friendlyError(0x80073D02u).find(L"יש לסגור")!=std::wstring::npos,"Hebrew error translation");
    require(friendlyError(0x80073D06u).find(L"גרסה חדשה יותר")!=std::wstring::npos,"Hebrew newer-version translation");
    require(friendlyError(0xD0000272u).find(L"רישיון")!=std::wstring::npos,"Hebrew activation diagnostic");
    require(friendlyError(0x800704CFu).find(L"\u05e8\u05e9\u05ea")!=std::wstring::npos,"Hebrew network diagnostic");
    hebrewUi=false;require(friendlyError(0xD0000272u).find(L"first launch")!=std::wstring::npos,"English activation diagnostic");
    require(friendlyError(0x800704CFu).find(L"network")!=std::wstring::npos,"English network diagnostic");
    hebrewUi=originalLanguage;
    const Identity app{L"App",L"CN=Test",false,false},framework{L"Framework",L"CN=Test",true,false},resourceIdentity{L"Resource",L"CN=Test",false,true};
    require(shortIdentity(L"Example.App_1.2.3.4_x64__abc")==L"Example.App 1.2.3.4"&&shortIdentity(L"App")==L"App","short identity");
    require(shortPublisher(L"CN=Example Corp, O=Other")==L"Example Corp"&&shortPublisher(L"CN=\"A, B\", O=X")==L"CN=\"A, B\", O=X"&&shortPublisher(L"O=X, CN=Y")==L"O=X, CN=Y","short publisher never hides an unusual name");
    require(validDeploymentRoles({app})&&validDeploymentRoles({app,framework})&&!validDeploymentRoles({framework})&&!validDeploymentRoles({app,app})&&!validDeploymentRoles({app,resourceIdentity})&&!validDeploymentRoles({}),"deployment role validation");
    require(boundedProgress(0)==0&&boundedProgress(62)==62&&boundedProgress(100)==100&&boundedProgress(999)==100,"progress bounds");
    require(hashValid(std::wstring(64,L'A'))&&!hashValid(L"bad"),"hash input test");
    require(packagePath(L"C:\\x.MSIX")&&isBundle(L"C:\\x.AppxBundle")&&!packagePath(L"C:\\x.emsix"),"extension test");
    require(!drivePath(L"\\\\server\\share\\a.msix")&&!drivePath(L"C:\\x.msix:stream"),"path test");
    require(fileUri(L"C:\\a #%.msix")==L"file:///C:/a%20%23%25.msix","URI escape test");
    const std::wstring unicode=L"C:\\Fixture\\\u05d1\u05d3\u05d9\u05e7\u05d4\\Temp\\main.msix";
    require(fileUri(unicode)==L"file:///C:/Fixture/\u05d1\u05d3\u05d9\u05e7\u05d4/Temp/main.msix","Unicode URI must preserve UTF-16");
    (void)deploymentUri(unicode);
    (void)deploymentUri(L"C:\\a #%.msix");
    (void)deploymentUri(L"C:\\a %20 #.msix");
    FrameworkKey wanted,newer,older,wrongArch,wrongPublisher,resource;
    require(frameworkKey(L"Example.Lib_2.0.0.0_x64__abc",wanted)&&frameworkKey(L"Example.Lib_2.1.0.0_x64__abc",newer)&&frameworkKey(L"Example.Lib_1.9.0.0_x64__abc",older),"framework identity test");
    require(frameworkKey(L"Example.Lib_3.0.0.0_x86__abc",wrongArch)&&frameworkKey(L"Example.Lib_3.0.0.0_x64__other",wrongPublisher),"framework identity mismatch test");
    require(frameworkCovers(wanted,wanted)&&frameworkCovers(wanted,newer)&&!frameworkCovers(wanted,older)&&!frameworkCovers(wanted,wrongArch)&&!frameworkCovers(wanted,wrongPublisher),"framework reuse selection test");
    require(!frameworkKey(L"Example.Lib_3.0.0.0_x64_en-us_abc",resource)&&!frameworkKey(L"Example.Lib_65536.0.0.0_x64__abc",resource),"framework rejects resource or malformed version");
    HashContext ctx;unsigned char abc[]={'a','b','c'};ctx.add(abc,3);
    require(ctx.finish()==L"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","SHA-256 known answer");
    require(bestEffortSignature([]{return PackageSignatureKind::Store;})==PackageSignatureKind::Store,"Store signature diagnostic");
    require(bestEffortSignature([]()->PackageSignatureKind{throw std::runtime_error("simulated");})==std::nullopt,"Signature query failure is nonfatal");
    require(bestEffortSignature([]()->PackageSignatureKind{throw hresult_error(E_FAIL);})==std::nullopt,"WinRT signature query failure is nonfatal");
    require(std::wstring(signatureName(PackageSignatureKind::Store))==L"Store"&&std::wstring(signatureName(PackageSignatureKind::None))==L"None"&&std::wstring(signatureName(std::nullopt))==L"Unknown","Signature CLI label");
    std::wcout<<L"LICENSE_DIAGNOSTICS_PASS\n";
    std::wcout<<L"SELF_TEST_PASS\n";
}
#endif
static void usage(){
    std::wcout<<L"StorePack Offline installer\n"
       L"  --gui|--gui-he|--gui-en (embedded installer; graphical consent)\n  --cli (embedded installer; terminal consent)\n  --cli-all-resources (bundle only; terminal consent)\n"
#ifdef MSO_ENABLE_SELF_TEST
       L"  --self-test\n"
#endif
       L"  --embedded-check <archive or EXE path>\n  --archive-check <archive or EXE path>\n  --inspect <absolute package path>\n"
       L"  --check|--install <path> <sha256> <package full name> [dependency path/hash/full name ...]\n"
       L"Use independently trusted digests and expected identities. --inspect alone is not trust verification.\n"
       L"Installation is per current user; no policy or license changes. Windows enforces trust.\n";
}
static int run(int argc,wchar_t** argv){
    if(argc==1||(argc==2&&(std::wstring(argv[1])==L"--gui"||std::wstring(argv[1])==L"--gui-he"||std::wstring(argv[1])==L"--gui-en"||std::wstring(argv[1])==L"--cli"||std::wstring(argv[1])==L"--cli-all-resources"))){const auto path=selfPath();if(hasOverlay(path))return embedded(path,true,argc==2&&std::wstring(argv[1])==L"--cli-all-resources");if(graphical)MessageBoxW(nullptr,L"This is the installer engine without an embedded package.",installerTitle,MB_OK|MB_ICONINFORMATION);graphical=false;usage();return 0;}
    if(argc==2&&std::wstring(argv[1])==L"--help"){usage();return 0;}
#ifdef MSO_ENABLE_SELF_TEST
    if(argc==2&&std::wstring(argv[1])==L"--self-test"){selfTest();return 0;}
#endif
    const std::wstring mode=argv[1];
    if(mode==L"--embedded-check"&&argc==3)return embedded(argv[2],false);
    if(mode==L"--archive-check"&&argc==3){
        msozip::Reader reader{std::filesystem::path(argv[2])};reader.verify();
        for(const auto& entry:reader.entries)std::cout<<entry.name<<" "<<entry.size<<" bytes\n";
        std::cout<<"ARCHIVE_CHECK_PASS (structure and CRC only; not authenticity)\n";return 0;
    }
    if(mode==L"--inspect"&&argc==3){
        LocalFile f(argv[2]);auto digest=sha256(f.h);auto id=identity(f);
        std::wcout<<L"SHA256: "<<digest<<L"\nPackageFullName: "<<id.full<<L"\nPublisher: "<<id.publisher<<L"\nRole: "<<(id.framework?L"Framework":id.resource?L"Resource":isBundle(f.path)?L"Bundle":L"Application")<<L"\nTrust: NOT VERIFIED\n";
        return 0;
    }
    require((mode==L"--check"||mode==L"--install")&&argc>=5&&(argc-2)%3==0&&(argc-2)/3<=128,"Invalid arguments (see --help)");
    std::vector<std::unique_ptr<LocalFile>> files;
    std::vector<Uri> uris;
    std::vector<Identity> identities;
    std::set<std::wstring> names,paths;
    for(int i=2;i<argc;i+=3){
        const std::wstring expectedHash=lower(argv[i+1]),expectedName=argv[i+2];
        require(hashValid(expectedHash)&&!expectedName.empty()&&expectedName.size()<=255,"Invalid expected hash or identity");
        auto file=std::make_unique<LocalFile>(argv[i]);
        require(paths.insert(lower(file->path)).second,"Duplicate package path");
        require(sha256(file->h)==expectedHash,"SHA-256 mismatch");
        auto id=identity(*file);
        require(lower(id.full)==lower(expectedName),"Package identity mismatch");
        require(names.insert(lower(id.full)).second,"Duplicate package identity");
        std::wcout<<L"Checked "<<id.full<<L"\nPublisher: "<<id.publisher<<L"\n";
        uris.push_back(deploymentUri(file->path));
        identities.push_back(id);
        files.push_back(std::move(file));
    }
    require(validDeploymentRoles(identities),"Invalid deployment roles: main must be an application and dependencies must be standalone frameworks");
    if(mode==L"--check"){std::wcout<<L"PREFLIGHT_PASS (hash, identity and roles only; Windows trust not yet checked)\n";return 0;}
    return deploy(uris,identities,isBundle(files.front()->path));
}
static bool validStdHandle(HANDLE h){
    return h&&h!=INVALID_HANDLE_VALUE&&GetFileType(h)!=FILE_TYPE_UNKNOWN;
}
static bool redirectedHandle(HANDLE h){
    if(!validStdHandle(h))return false;
    const auto type=GetFileType(h);
    return type==FILE_TYPE_PIPE||type==FILE_TYPE_DISK;
}
// GUI subsystem processes do not receive an automatic console. Preserve
// inherited pipe/file handles across AttachConsole and reconnect the CRT
// only when its standard stream is not already bound to the right handle.
static void bindStandard(FILE* stream,int descriptor,DWORD slot,HANDLE desired,bool input){
    if(!validStdHandle(desired))return;
    const auto current=_fileno(stream);
    if(current>=0&&reinterpret_cast<HANDLE>(_get_osfhandle(current))==desired)return;
    HANDLE duplicate=nullptr;
    if(!DuplicateHandle(GetCurrentProcess(),desired,GetCurrentProcess(),&duplicate,0,FALSE,DUPLICATE_SAME_ACCESS))return;
    const auto fd=_open_osfhandle(reinterpret_cast<intptr_t>(duplicate),_O_TEXT|(input?_O_RDONLY:_O_WRONLY));
    if(fd<0){CloseHandle(duplicate);return;}
    // freopen assigns a real CRT descriptor to a GUI stdio stream that
    // otherwise has the special no-console descriptor (-2).
    if(current<0){
        FILE* replacement=nullptr;
        if(freopen_s(&replacement,"NUL",input?"r":"w",stream)!=0||!replacement){_close(fd);return;}
    }
    const auto dest=_fileno(stream);
    if(dest>=0&&dest!=fd){
        if(_dup2(fd,dest)!=0){_close(fd);return;}
        _close(fd);
    }else if(dest<0){_close(fd);return;}
    const auto actual=_fileno(stream);
    if(actual>=0)SetStdHandle(slot,reinterpret_cast<HANDLE>(_get_osfhandle(actual)));
    clearerr(stream);
    (void)descriptor;
}
static bool initializeCli(bool tryParent){
    constexpr DWORD slots[]{STD_INPUT_HANDLE,STD_OUTPUT_HANDLE,STD_ERROR_HANDLE};
    HANDLE inherited[3]{};
    bool redirected=false;
    for(unsigned i=0;i<3;++i){
        const auto h=GetStdHandle(slots[i]);
        if(redirectedHandle(h)){
            redirected=true;
            DuplicateHandle(GetCurrentProcess(),h,GetCurrentProcess(),&inherited[i],0,FALSE,DUPLICATE_SAME_ACCESS);
        }
    }
    const bool attached=tryParent&&AttachConsole(ATTACH_PARENT_PROCESS);
    FILE* streams[]{stdin,stdout,stderr};
    for(int i=0;i<3;++i){
        const auto desired=inherited[i]?inherited[i]:GetStdHandle(slots[i]);
        bindStandard(streams[i],i,slots[i],desired,i==0);
        if(inherited[i])CloseHandle(inherited[i]);
    }
    std::cin.clear();std::cout.clear();std::cerr.clear();
    std::wcin.clear();std::wcout.clear();std::wcerr.clear();
    return attached||redirected;
}
static int installerMain(int argc,wchar_t** argv){
    const auto mode=argc==2?std::wstring(argv[1]):std::wstring{};
    const bool explicitGui=mode==L"--gui"||mode==L"--gui-he"||mode==L"--gui-en";
    hebrewUi=mode==L"--gui-he"||(mode!=L"--gui-en"&&PRIMARYLANGID(GetUserDefaultUILanguage())==LANG_HEBREW);
    const bool cli=explicitGui?false:initializeCli(true);
    graphical=explicitGui||(argc==1&&!cli);
    int code=0;uint32_t hr=0;
    std::wstring detail;
    try{init_apartment(apartment_type::multi_threaded);code=run(argc,argv);}
    catch(hresult_error const& e){std::wcerr<<L"Windows error 0x"<<std::hex<<static_cast<uint32_t>(e.code().value)<<L": "<<e.message().c_str()<<L"\n";code=3;hr=static_cast<uint32_t>(e.code().value); wchar_t hex[16]{};swprintf_s(hex,L"0x%08X",static_cast<unsigned>(e.code().value));detail=std::wstring(hex)+L": "+e.message().c_str();}
    catch(std::exception const& e){std::cerr<<e.what()<<"\n";code=2;detail=to_hstring(e.what()).c_str();}
    if(graphical&&code!=4)showOutcome(code,hr,detail);
    return code;
}

int WINAPI wWinMain(HINSTANCE,HINSTANCE,PWSTR,int){
    int argc=0;
    auto argv=CommandLineToArgvW(GetCommandLineW(),&argc);
    if(!argv)return 2;
    const int result=installerMain(argc,argv);
    std::cout.flush();std::cerr.flush();std::wcout.flush();std::wcerr.flush();
    LocalFree(argv);
    return result;
}
