"""End-to-end staging preflight with a synthetic unsigned package. Never deploys."""
import hashlib, io, json, os, pathlib, struct, subprocess, sys, tempfile, zipfile
exe=pathlib.Path(sys.argv[1]).resolve()
makeappx=sys.argv[2]

def run(args, expected, marker, env=None):
    p=subprocess.run([str(exe),*map(str,args)],capture_output=True,text=True,errors='replace',env=env,timeout=30)
    if p.returncode!=expected or marker not in p.stdout+p.stderr:
        raise AssertionError((args,p.returncode,p.stdout,p.stderr))
    return p.stdout

def overlay(data, metadata, prefix=b'MZ', extra=()):
    b=io.BytesIO()
    with zipfile.ZipFile(b,'w',compression=zipfile.ZIP_STORED) as z:
        z.writestr('manifest.json',metadata)
        z.writestr('main.msix',data)
        for name,payload in extra:z.writestr(name,payload)
        z.comment=b'\0'*24
    raw=bytearray(b.getvalue())
    raw[-24:]=struct.pack('<8sQQ',b'MSOZIP01',len(prefix),len(raw))
    return prefix+raw

with tempfile.TemporaryDirectory() as d:
    root=pathlib.Path(d)
    source=root/'package';source.mkdir()
    (source/'AppxManifest.xml').write_text('''<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10">
 <Identity Name="Example.MSOFixture" Publisher="CN=MSO Fixture" Version="1.0.0.0" ProcessorArchitecture="neutral"/>
 <Properties><DisplayName>MSO Fixture</DisplayName><PublisherDisplayName>MSO Fixture</PublisherDisplayName><Logo>logo.png</Logo><Framework>true</Framework></Properties>
 <Dependencies><TargetDeviceFamily Name="Windows.Universal" MinVersion="10.0.17763.0" MaxVersionTested="10.0.22621.0"/></Dependencies>
 <Resources><Resource Language="en-us"/></Resources>
</Package>''',encoding='utf-8')
    import base64
    (source/'logo.png').write_bytes(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFZkAAAAASUVORK5CYII='))
    package=root/'fixture.msix'
    subprocess.run([makeappx,'pack','/d',str(source),'/p',str(package),'/nv','/o'],check=True)
    inspected=run(['--inspect',package],0,'PackageFullName:')
    assert 'Role: Framework' in inspected,inspected
    identity=next(line.split(': ',1)[1].strip() for line in inspected.splitlines() if line.startswith('PackageFullName:'))
    framework_data=package.read_bytes()
    framework_identity=identity
    # An unsigned synthetic application, used only for preflight/cancel.
    # Never pass INSTALL consent for this fixture.
    manifest_path=source/'AppxManifest.xml'
    xml=manifest_path.read_text(encoding='utf-8').replace('Example.MSOFixture','Example.MSOApp').replace('<Framework>true</Framework>','').replace('</Package>','<Applications><Application Id="App" Executable="App.exe" EntryPoint="Example.MSOApp.App"><uap:VisualElements DisplayName="Fixture" Description="Fixture" BackgroundColor="transparent" Square150x150Logo="logo.png" Square44x44Logo="logo.png"/></Application></Applications></Package>').replace('xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"','xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10" xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"')
    manifest_path.write_text(xml,encoding='utf-8')
    (source/'App.exe').write_bytes(b'Not an executable; preflight fixture only')
    app=root/'app.msix'
    subprocess.run([makeappx,'pack','/d',str(source),'/p',str(app),'/nv','/o'],check=True)
    inspected=run(['--inspect',app],0,'Role: Application')
    identity=next(line.split(': ',1)[1].strip() for line in inspected.splitlines() if line.startswith('PackageFullName:'))
    data=app.read_bytes()
    item={'file':'main.msix','sha256':hashlib.sha256(data).hexdigest(),'identity':identity}
    def metadata(obj):return json.dumps(obj,separators=(',',':')).encode('ascii')
    valid={'version':1,'files':[item]}
    archive=root/'fixture.exe'
    temp=root/'staging';temp.mkdir()
    env=dict(os.environ,TEMP=str(temp),TMP=str(temp))
    def check(label,meta,expected,marker,payload=data):
        archive.write_bytes(overlay(payload,meta))
        run(['--embedded-check',archive],expected,marker,env)
        assert not list(temp.iterdir()),('staging cleanup',label,list(temp.iterdir()))
        print('PASS',label)
    check('valid unsigned package preflight',metadata(valid),0,'EMBEDDED_PREFLIGHT_PASS')
    v2={'version':2,'displayNameUtf8':'מחשבון'.encode('utf-8').hex(),'target':'x64','files':[item]}
    check('v2 UTF-8 display preflight',metadata(v2),0,'Manifest v2 target: x64')
    v3={'version':3,'displayNameUtf8':v2['displayNameUtf8'],'target':'x64','mainKind':'store-msix','files':[item]}
    check('v3 Store source hint',metadata(v3),0,'MainKind=store-msix')
    check('v3 invalid kind',metadata(dict(v3,mainKind='unknown')),2,'Invalid main package kind')
    check('v3 wrong architecture',metadata(dict(v3,target='arm64')),2,'Installer target does not match native engine')
    check('v3 duplicate kind',metadata(v3).replace(b'"mainKind":"store-msix"',b'"mainKind":"store-msix","mainKind":"store-msix"'),2,'Invalid canonical manifest')
    check('v2 malformed hex',metadata(dict(v2,displayNameUtf8='zz')),2,'Invalid display name encoding')
    check('v2 invalid UTF-8',metadata(dict(v2,displayNameUtf8='ff')),2,'Invalid display name UTF-8')
    check('v2 NUL label',metadata(dict(v2,displayNameUtf8='00')),2,'Unsafe display name character')
    check('v2 bidi override',metadata(dict(v2,displayNameUtf8='\u202e'.encode('utf-8').hex())),2,'Unsafe display name character')
    check('v2 wrong architecture',metadata(dict(v2,target='arm64')),2,'Installer target does not match native engine')
    check('v2 unknown target',metadata(dict(v2,target='arm')),2,'Invalid installer target')
    check('v2 extra key',metadata(dict(v2,unexpected=True)),2,'Invalid canonical manifest')
    check('v2 wrong identity despite friendly label',metadata(dict(v2,files=[dict(item,identity='Wrong_1.0.0.0_neutral__abc')])),2,'Embedded package identity mismatch')
    check('v2 wrong hash despite friendly label',metadata(dict(v2,files=[dict(item,sha256='0'*64)])),2,'Embedded SHA-256 mismatch')

    check('hash mismatch',metadata({'version':1,'files':[dict(item,sha256='0'*64)]}),2,'Embedded SHA-256 mismatch')
    check('identity mismatch',metadata({'version':1,'files':[dict(item,identity='Wrong_1.0.0.0_neutral__abc')]}),2,'Embedded package identity mismatch')
    check('duplicate key',metadata(valid).replace(b'"version":1',b'"version":1,"version":1'),2,'Invalid canonical manifest')
    check('extra file',metadata({'version':1,'files':[item,dict(item,file='dep-001.msix',identity='Other')]}),2,'Manifest/archive file count mismatch')
    check('traversal',metadata({'version':1,'files':[dict(item,file='../main.msix')]}),2,'Invalid manifest character')
    check('trailing metadata',metadata(valid)+b' ',2,'Trailing manifest data')
    check('invalid package',metadata({'version':1,'files':[dict(item,sha256=hashlib.sha256(b'bad').hexdigest())]}),3,'Windows error',b'bad')
    # Hebrew and URI-special characters in the staging root, with no deployment.
    unicode_temp=root/'\u05e9\u05dc\u05d5\u05dd # %';unicode_temp.mkdir()
    unicode_env=dict(os.environ,TEMP=str(unicode_temp),TMP=str(unicode_temp))
    archive.write_bytes(overlay(data,metadata(valid)))
    run(['--embedded-check',archive],0,'EMBEDDED_PREFLIGHT_PASS',unicode_env)
    assert not list(unicode_temp.iterdir())
    print('PASS Unicode staging path round-trip')
    # Real compiled stub plus payload, with explicit cancellation; no deployment.
    own=root/'self.exe';own.write_bytes(overlay(data,metadata(valid),exe.read_bytes()))
    p=subprocess.run([str(own)],input='NO\n',capture_output=True,text=True,errors='replace',env=env)
    assert p.returncode==4 and 'Installation cancelled' in p.stdout,(p.returncode,p.stdout,p.stderr)
    assert not list(temp.iterdir())
    print('PASS self-overlay consent cancellation')
    p=subprocess.run([str(own),'--cli-all-resources'],input='NO\n',capture_output=True,text=True,errors='replace',env=env,timeout=30)
    assert p.returncode==2 and 'All-resource deployment requires a bundle' in p.stderr,(p.returncode,p.stdout,p.stderr)
    assert 'Submitting ' not in p.stdout and 'Type INSTALL' not in p.stdout and not list(temp.iterdir())
    print('PASS resource option rejects standalone package before consent')
    # Framework-as-main must now fail even in non-deploying preflight.
    framework_item=dict(item,sha256=hashlib.sha256(framework_data).hexdigest(),identity=framework_identity)
    framework_meta=metadata({'version':1,'files':[framework_item]})
    check('framework as main rejected in preflight',framework_meta,2,'Invalid deployment roles',framework_data)
    own.write_bytes(overlay(framework_data,framework_meta,exe.read_bytes()))
    p=subprocess.run([str(own),'--cli'],input='INSTALL\n',capture_output=True,text=True,errors='replace',env=env,timeout=30)
    assert p.returncode==2 and 'Invalid deployment roles' in p.stderr,(p.returncode,p.stdout,p.stderr)
    assert 'Submitting ' not in p.stdout and 'Type INSTALL' not in p.stdout and not list(temp.iterdir())
    print('PASS framework as main rejected before consent')
    dep=dict(framework_item,file='dep-001.msix')
    archive.write_bytes(overlay(data,metadata({'version':1,'files':[item,dep]}),extra=[(dep['file'],framework_data)]))
    run(['--embedded-check',archive],0,'EMBEDDED_PREFLIGHT_PASS',env)
    assert not list(temp.iterdir())
    print('PASS valid application and framework roles')
    wrong_main=dict(framework_item)
    wrong_dep=dict(item,file='dep-001.msix')
    archive.write_bytes(overlay(framework_data,metadata({'version':1,'files':[wrong_main,wrong_dep]}),extra=[(wrong_dep['file'],data)]))
    run(['--embedded-check',archive],2,'Invalid deployment roles',env)
    assert not list(temp.iterdir())
    print('PASS reversed deployment roles rejected')
print('EMBEDDED_FIXTURES_PASS')
