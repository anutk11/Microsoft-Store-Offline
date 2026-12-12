const test = require("node:test"),
  assert = require("node:assert/strict");
const w = require(
  process.env.STOREPACK_TEST_ENGINE
    ? require("node:path").resolve(process.env.STOREPACK_TEST_ENGINE)
    : "../userscript/Microsoft-Store-Offline.user.js",
);
const hash = "a".repeat(64),
  sha = "b".repeat(40),
  family = "Example.App_8wekyb3d8bbwe",
  target = {
    id: "9WZDNCRFHVN5",
    family,
    publisher: "Example Inc.",
    title: "Example App",
    arch: "x64",
  };
const header =
  "PackageIdentifier: Example.App\nPackageVersion: 2.0\nInstallerType: msi\nPackageFamilyName: " +
  family +
  "\nManifestType: installer\nManifestVersion: 1.6.0\nInstallers:\n";
const row = (arch = "x64", url = "https://example.org/app.msi", digest = hash) =>
  "  - Architecture: " +
  arch +
  "\n    InstallerUrl: " +
  url +
  "\n    InstallerSha256: " +
  digest +
  "\n    Scope: machine\n";
const yaml = header + row("x86") + row("x64") + row("neutral");
test("Winget YAML root defaults and architecture filtering", () => {
  const p = w.parseWingetYaml(yaml);
  assert.equal(p.installers.length, 3);
  const rows = w.wingetInstallerRows(p, null, target);
  assert.deepEqual(
    rows.map((x) => x.arch),
    ["x64", "neutral"],
  );
  assert.equal(rows[0].match, 3);
  assert.equal(rows[0].sha256, hash);
  assert.equal(rows[0].scope, "machine");
  assert.throws(() => w.parseWingetYaml(yaml + "    InstallerSha256: " + hash + "\n"), /Duplicate/);
  assert.throws(() =>
    w.parseWingetYaml(yaml.replace("InstallerType: msi", "InstallerType: &x msi")),
  );
  assert.throws(() =>
    w.parseWingetYaml(yaml.replace("ManifestVersion: 1.6.0", "ManifestVersion: [1,6,0]")),
  );
});
test("strict identity and manifest validation", () => {
  const p = w.parseWingetYaml(yaml),
    bad = { ...target, family: "Example.Other_8wekyb3d8bbwe" };
  assert.deepEqual(w.wingetInstallerRows(p, null, bad), []);
  const noFamily = w.parseWingetYaml(yaml.replace("PackageFamilyName: " + family + "\n", ""));
  const locale = {
    PackageIdentifier: "Example.App",
    PackageVersion: "2.0",
    ManifestType: "defaultLocale",
    Publisher: "Example Inc.",
    PackageName: "Example App",
  };
  assert.equal(w.wingetInstallerRows(noFamily, locale, target).length, 2);
  assert.deepEqual(
    w.wingetInstallerRows(noFamily, { ...locale, Publisher: "Example Fraud" }, target),
    [],
  );
  assert.deepEqual(
    w.wingetInstallerRows(noFamily, { ...locale, PackageName: "Example Apps" }, target),
    [],
  );
  const product = w.parseWingetYaml(
    yaml.replace("PackageFamilyName: " + family, "ProductId: " + target.id),
  );
  assert.equal(w.wingetInstallerRows(product, null, target)[0].match, 2);
  for (const invalid of [
    header + row("x64", "http://example.org/a"),
    header + row("x64", "https://example.org/a", "bad"),
    header + row().replace("    InstallerSha256: " + hash + "\n", ""),
  ])
    assert.deepEqual(w.wingetInstallerRows(w.parseWingetYaml(invalid), null, target), []);
  const msix = w.parseWingetYaml(yaml.replace("InstallerType: msi", "InstallerType: msix"));
  assert.equal(w.wingetInstallerRows(msix, null, target)[0].signatureUnknown, true);
});
const storage = () => {
  const m = new Map();
  return { get: (k) => m.get(k), set: (k, v) => m.set(k, v) };
};
function fixture(url) {
  assert(w.wingetEndpoint(url));
  if (url.endsWith("git/ref/heads/master"))
    return {
      status: 200,
      text: JSON.stringify({ ref: "refs/heads/master", object: { type: "commit", sha } }),
    };
  if (url.includes("/contents/"))
    return {
      status: 200,
      text: JSON.stringify([{ name: "2.0", type: "dir", path: "manifests/e/Example/App/2.0" }]),
    };
  if (url.endsWith(".installer.yaml")) return { status: 200, text: yaml };
  return { status: 404, text: "" };
}
test("Winget cache positive and negative, bounded rate limit", async () => {
  const s = storage();
  let calls = 0;
  const get = async (u) => {
    calls++;
    return fixture(u);
  };
  const a = await w.lookupWinget(target, "Example.App", get, s, () => 1000);
  assert.equal(a.rows.length, 2);
  assert.equal(a.cached, false);
  const n = calls;
  const b = await w.lookupWinget(target, "Example.App", get, s, () => 2000);
  assert.equal(b.cached, true);
  assert.equal(calls, n);
  const negative = storage(),
    miss = async (u) => (u.endsWith("master") ? fixture(u) : { status: 404, text: "" });
  assert.equal(
    (await w.lookupWinget(target, "Example.Missing", miss, negative, () => 1000)).rows.length,
    0,
  );
  assert.equal(
    (
      await w.lookupWinget(
        target,
        "Example.Missing",
        () => {
          throw Error("must not fetch");
        },
        negative,
        () => 2000,
      )
    ).cached,
    true,
  );
  for (const code of [403, 429]) {
    const limited = storage();
    let hits = 0;
    const denied = async () => {
      hits++;
      return { status: code, text: "" };
    };
    await assert.rejects(
      w.lookupWinget(target, "Example.App", denied, limited, () => 1000),
      /rate limit/,
    );
    await assert.rejects(
      w.lookupWinget(target, "Example.App", denied, limited, () => 2000),
      /rate limit/,
    );
    assert.equal(hits, 1);
  }
});
test("PowerShell verification is digest comparison and URL policy is narrow", () => {
  assert.match(w.wingetHashCommand(hash), /Get-FileHash.*-ieq/);
  assert.throws(() => w.wingetHashCommand("';evil"));
  assert(!w.wingetEndpoint("https://api.github.com/repos/other/winget-pkgs/git/ref/heads/master"));
  assert(
    !w.wingetEndpoint(
      "https://raw.githubusercontent.com/microsoft/winget-pkgs/master/manifests/e/Example/App/2.0/Example.App.installer.yaml",
    ),
  );
});

// Official historical Windows Terminal installer manifest fixture (microsoft/winget-pkgs).
const officialTerminal =
  "# Created with YamlCreate.ps1 v2.4.3 $debug=AUSU.CRLF.7-4-6.Win32NT\n# yaml-language-server: $schema=https://aka.ms/winget-manifest.installer.1.9.0.schema.json\n\nPackageIdentifier: Microsoft.WindowsTerminal\nPackageVersion: 1.9.1942.0\nPlatform:\n- Windows.Desktop\nMinimumOSVersion: 10.0.18362.0\nInstallerType: msix\nInstallModes:\n- silent\nPackageFamilyName: Microsoft.WindowsTerminal_8wekyb3d8bbwe\nInstallers:\n- Architecture: x64\n  InstallerUrl: https://github.com/microsoft/terminal/releases/download/v1.9.1942.0/Microsoft.WindowsTerminal_1.9.1942.0_8wekyb3d8bbwe.msixbundle\n  InstallerSha256: 578D987D58B3CE5F6BF3316C6A5AECE8EB6B94DBCD1963413D81CB313D6C28D5\n  SignatureSha256: 889A0BA756E74386F95A37F6A813C6D383DC21349A2D18E2B192D4E0E7F80659\n- Architecture: arm64\n  InstallerUrl: https://github.com/microsoft/terminal/releases/download/v1.9.1942.0/Microsoft.WindowsTerminal_1.9.1942.0_8wekyb3d8bbwe.msixbundle\n  InstallerSha256: 578D987D58B3CE5F6BF3316C6A5AECE8EB6B94DBCD1963413D81CB313D6C28D5\n  SignatureSha256: 889A0BA756E74386F95A37F6A813C6D383DC21349A2D18E2B192D4E0E7F80659\n- Architecture: x86\n  InstallerUrl: https://github.com/microsoft/terminal/releases/download/v1.9.1942.0/Microsoft.WindowsTerminal_1.9.1942.0_8wekyb3d8bbwe.msixbundle\n  InstallerSha256: 578D987D58B3CE5F6BF3316C6A5AECE8EB6B94DBCD1963413D81CB313D6C28D5\n  SignatureSha256: 889A0BA756E74386F95A37F6A813C6D383DC21349A2D18E2B192D4E0E7F80659\nManifestType: installer\nManifestVersion: 1.9.0\n";
test("official indentless YAML lists and MSIX signature uncertainty", () => {
  const p = w.parseWingetYaml(officialTerminal);
  assert.equal(p.installers.length, 3);
  const r = w.wingetInstallerRows(p, null, {
    id: "9N0DX20HK701",
    family: "Microsoft.WindowsTerminal_8wekyb3d8bbwe",
    arch: "arm64",
  });
  assert.equal(r.length, 1);
  assert.equal(r[0].signatureUnknown, true);
  assert.equal(r[0].arch, "arm64");
});
test("nested AppsAndFeaturesEntries are not promoted to identity fields", () => {
  const p = w.parseWingetYaml(
    header +
      row() +
      "    AppsAndFeaturesEntries:\n    - DisplayName: Other\n      Publisher: Other\n",
  );
  assert.equal(p.installers.length, 1);
  assert.equal(w.wingetInstallerRows(p, null, target).length, 1);
});

// Real multi-architecture Win32 manifest and matching en-US locale from the official repository.
const vlcInstaller =
  "# Created by Anthelion using komac v2.17.0\r\n# yaml-language-server: $schema=https://aka.ms/winget-manifest.installer.1.12.0.schema.json\r\n\r\nPackageIdentifier: VideoLAN.VLC\r\nPackageVersion: 3.0.24\r\nMinimumOSVersion: 6.1.7600.0\r\nCommands:\r\n- vlc\r\nFileExtensions:\r\n- '264'\r\n- 3g2\r\n- 3ga\r\n- 3gp\r\n- 3gp2\r\n- 3gpp\r\n- '669'\r\n- a52\r\n- aac\r\n- ac3\r\n- adt\r\n- adts\r\n- aif\r\n- aifc\r\n- aiff\r\n- amb\r\n- amr\r\n- amv\r\n- aob\r\n- ape\r\n- asf\r\n- asx\r\n- au\r\n- avi\r\n- awb\r\n- b4s\r\n- bik\r\n- bin\r\n- caf\r\n- cda\r\n- crf\r\n- cue\r\n- dash\r\n- dav\r\n- divx\r\n- drc\r\n- dts\r\n- dv\r\n- dvr\r\n- dvr-ms\r\n- evo\r\n- f4v\r\n- flac\r\n- flv\r\n- gvi\r\n- gxf\r\n- ifo\r\n- iso\r\n- it\r\n- kar\r\n- m1v\r\n- m2t\r\n- m2ts\r\n- m2v\r\n- m3u\r\n- m3u8\r\n- m4a\r\n- m4b\r\n- m4p\r\n- m4v\r\n- m5p\r\n- mid\r\n- mka\r\n- mkv\r\n- mod\r\n- mov\r\n- mp1\r\n- mp2\r\n- mp2v\r\n- mp3\r\n- mp4\r\n- mp4v\r\n- mpa\r\n- mpc\r\n- mpe\r\n- mpeg\r\n- mpeg1\r\n- mpeg2\r\n- mpeg4\r\n- mpg\r\n- mpga\r\n- mpv2\r\n- mts\r\n- mtv\r\n- mus\r\n- mxf\r\n- nsv\r\n- nuv\r\n- oga\r\n- ogg\r\n- ogm\r\n- ogv\r\n- ogx\r\n- oma\r\n- opus\r\n- pls\r\n- ps\r\n- qcp\r\n- ra\r\n- ram\r\n- rec\r\n- rm\r\n- rmi\r\n- rmvb\r\n- rpl\r\n- s3m\r\n- sdp\r\n- sid\r\n- snd\r\n- spx\r\n- sub\r\n- tak\r\n- thd\r\n- thp\r\n- tod\r\n- tp\r\n- ts\r\n- tta\r\n- tts\r\n- txd\r\n- vlc\r\n- vob\r\n- voc\r\n- vqf\r\n- vro\r\n- w64\r\n- wav\r\n- wax\r\n- webm\r\n- wm\r\n- wma\r\n- wmv\r\n- wtv\r\n- wv\r\n- wvx\r\n- xa\r\n- xesc\r\n- xm\r\n- xspf\r\n- zab\r\nReleaseDate: 2026-09-21\r\nInstallers:\r\n- Architecture: x86\r\n  InstallerType: nullsoft\r\n  Scope: machine\r\n  InstallerUrl: https://download.videolan.org/pub/videolan/vlc/3.0.24/win32/vlc-3.0.24-win32.exe\r\n  InstallerSha256: 39928615829553BF71810119EA6ECD20CD2FA568E7EC5DFE2E48FD30819CF77A\r\n  UpgradeBehavior: install\r\n  ProductCode: VLC media player\r\n  AppsAndFeaturesEntries:\r\n  - ProductCode: VLC media player\r\n  ElevationRequirement: elevatesSelf\r\n  InstallationMetadata:\r\n    DefaultInstallLocation: '%ProgramFiles(x86)%\\VideoLAN\\VLC'\r\n- Architecture: x86\r\n  InstallerType: wix\r\n  Scope: machine\r\n  InstallerUrl: https://download.videolan.org/pub/videolan/vlc/3.0.24/win32/vlc-3.0.24-win32.msi\r\n  InstallerSha256: 6A55111E19CFD4B25390FED2744EEDD6F6C32D3D5BCE68EC4B3C2F0F47951EB0\r\n  InstallerSwitches:\r\n    InstallLocation: APPLICATIONFOLDER=\"<INSTALLPATH>\"\r\n  UpgradeBehavior: install\r\n  ProductCode: '{D3567AED-AF56-4FF1-98FD-BFF66F423F05}'\r\n  AppsAndFeaturesEntries:\r\n  - ProductCode: '{D3567AED-AF56-4FF1-98FD-BFF66F423F05}'\r\n    UpgradeCode: '{D2E0205B-0D3A-46E2-ADF7-0504FF48CF04}'\r\n  ElevationRequirement: elevatesSelf\r\n  InstallationMetadata:\r\n    DefaultInstallLocation: '%ProgramFiles(x86)%/VideoLAN/VLC'\r\n- Architecture: x86\r\n  InstallerType: zip\r\n  NestedInstallerType: portable\r\n  NestedInstallerFiles:\r\n  - RelativeFilePath: vlc-3.0.24/vlc.exe\r\n    PortableCommandAlias: vlc\r\n  InstallerUrl: https://download.videolan.org/pub/videolan/vlc/3.0.24/win32/vlc-3.0.24-win32.zip\r\n  InstallerSha256: 8511356AFD680817F3AEA624C63032D0936F3D77B2175FB36C8FC16ADF9744E8\r\n  ArchiveBinariesDependOnPath: true\r\n- Architecture: x64\r\n  InstallerType: nullsoft\r\n  Scope: machine\r\n  InstallerUrl: https://download.videolan.org/pub/videolan/vlc/3.0.24/win64/vlc-3.0.24-win64.exe\r\n  InstallerSha256: D711E1E1FE52052748C39080C7DCE63F6B7E4C315EFEDF1774A3F1957B782FF3\r\n  UpgradeBehavior: install\r\n  ProductCode: VLC media player\r\n  AppsAndFeaturesEntries:\r\n  - ProductCode: VLC media player\r\n  ElevationRequirement: elevatesSelf\r\n  InstallationMetadata:\r\n    DefaultInstallLocation: '%ProgramFiles%\\VideoLAN\\VLC'\r\n- Architecture: x64\r\n  InstallerType: wix\r\n  Scope: machine\r\n  InstallerUrl: https://download.videolan.org/pub/videolan/vlc/3.0.24/win64/vlc-3.0.24-win64.msi\r\n  InstallerSha256: 22172095CE4C2D5F5B600BB4C142D78105DB29A77FA59A931941876F3B20F6D0\r\n  InstallerSwitches:\r\n    InstallLocation: APPLICATIONFOLDER=\"<INSTALLPATH>\"\r\n  UpgradeBehavior: install\r\n  ProductCode: '{585C109D-9729-4B98-A2B8-EACD8885D115}'\r\n  AppsAndFeaturesEntries:\r\n  - ProductCode: '{585C109D-9729-4B98-A2B8-EACD8885D115}'\r\n    UpgradeCode: '{D2E0205B-0D3A-46E2-ADF7-0504FF48CF04}'\r\n  ElevationRequirement: elevatesSelf\r\n  InstallationMetadata:\r\n    DefaultInstallLocation: '%ProgramFiles%/VideoLAN/VLC'\r\n- Architecture: x64\r\n  InstallerType: zip\r\n  NestedInstallerType: portable\r\n  NestedInstallerFiles:\r\n  - RelativeFilePath: vlc-3.0.24/vlc.exe\r\n    PortableCommandAlias: vlc\r\n  InstallerUrl: https://download.videolan.org/pub/videolan/vlc/3.0.24/win64/vlc-3.0.24-win64.zip\r\n  InstallerSha256: FCF30850371AD10C9373CC4F0F4501E7DEE49E3E9AE9F20C72FB2661A1CA6323\r\n  ArchiveBinariesDependOnPath: true\r\n- Architecture: arm64\r\n  InstallerType: nullsoft\r\n  Scope: machine\r\n  InstallerUrl: https://download.videolan.org/pub/videolan/vlc/3.0.24/winarm64/vlc-3.0.24-winarm64.exe\r\n  InstallerSha256: 1377F8A7AA8094CF73BC5A36428A652F3DA41017FE16A522E0F7941723000BFB\r\n  UpgradeBehavior: install\r\n  ProductCode: VLC media player\r\n  AppsAndFeaturesEntries:\r\n  - ProductCode: VLC media player\r\n  ElevationRequirement: elevatesSelf\r\n  InstallationMetadata:\r\n    DefaultInstallLocation: '%ProgramFiles%\\VideoLAN\\VLC'\r\n- Architecture: arm64\r\n  InstallerType: wix\r\n  Scope: machine\r\n  InstallerUrl: https://download.videolan.org/pub/videolan/vlc/3.0.24/winarm64/vlc-3.0.24-winarm64.msi\r\n  InstallerSha256: A9F5268006D51CF593A8D20EDAC3CC70AA65FD87AC37FA0A62C7509531996AEE\r\n  InstallerSwitches:\r\n    InstallLocation: APPLICATIONFOLDER=\"<INSTALLPATH>\"\r\n  UpgradeBehavior: install\r\n  ProductCode: '{745B31F4-8241-4749-AC58-C307F9E9FEFF}'\r\n  AppsAndFeaturesEntries:\r\n  - ProductCode: '{745B31F4-8241-4749-AC58-C307F9E9FEFF}'\r\n    UpgradeCode: '{D2E0205B-0D3A-46E2-ADF7-0504FF48CF04}'\r\n  ElevationRequirement: elevatesSelf\r\n  InstallationMetadata:\r\n    DefaultInstallLocation: '%ProgramFiles%/VideoLAN/VLC'\r\n- Architecture: arm64\r\n  InstallerType: zip\r\n  NestedInstallerType: portable\r\n  NestedInstallerFiles:\r\n  - RelativeFilePath: vlc-3.0.24/vlc.exe\r\n    PortableCommandAlias: vlc\r\n  InstallerUrl: https://download.videolan.org/pub/videolan/vlc/3.0.24/winarm64/vlc-3.0.24-winarm64.zip\r\n  InstallerSha256: F096226211F67F8E06E50CD0D6A948D842DB128FF22A676DC1CA1CC6114BABA5\r\n  ArchiveBinariesDependOnPath: true\r\nManifestType: installer\r\nManifestVersion: 1.12.0\r\n";
const vlcLocale =
  "# Created by Anthelion using komac v2.17.0\r\n# yaml-language-server: $schema=https://aka.ms/winget-manifest.defaultLocale.1.12.0.schema.json\r\n\r\nPackageIdentifier: VideoLAN.VLC\r\nPackageVersion: 3.0.24\r\nPackageLocale: en-US\r\nPublisher: VideoLAN\r\nPublisherUrl: https://www.videolan.org/\r\nPublisherSupportUrl: https://www.videolan.org/support/\r\nAuthor: VideoLAN\r\nPackageName: VLC media player\r\nPackageUrl: https://www.videolan.org/vlc/\r\nLicense: GPL-2.0\r\nLicenseUrl: https://code.videolan.org/videolan/vlc/-/blob/HEAD/COPYING\r\nShortDescription: VLC is a free and open source cross-platform multimedia player and framework that plays most multimedia files, and various streaming protocols.\r\nDescription: |-\r\n  VLC is a free and open source cross-platform multimedia player and framework\r\n  that plays most multimedia files as well as DVDs, Audio CDs, VCDs, and various\r\n  streaming protocols.\r\n\r\n  Simple, fast and powerful\r\n    Plays everything - Files, Discs, Webcams, Devices and Streams.\r\n    Plays most codecs with no codec packs needed - MPEG-2, MPEG-4, H.264, MKV, WebM,\r\n      WMV, MP3...\r\n    Completely Free - no spyware, no ads and no user tracking.\r\nMoniker: vlc\r\nTags:\r\n- audio-player\r\n- audioplayer\r\n- cross-platform\r\n- dvd\r\n- foss\r\n- media-player\r\n- multimedia\r\n- video-player\r\nManifestType: defaultLocale\r\nManifestVersion: 1.12.0\r\n";

test("official VLC manifest: exact publisher and name, Win32 alternatives only", () => {
  const p = w.parseWingetYaml(vlcInstaller),
    loc = w.parseWingetYaml(vlcLocale).root;
  const target = {
    id: "9WZDNCRFHVN5",
    family: null,
    publisher: "VideoLAN",
    title: "VLC media player",
    arch: "x64",
  };
  // Store metadata here is a controlled fixture, not a live Store identity assertion.
  const r = w.wingetInstallerRows(p, loc, target);
  assert.equal(r.length, 2);
  assert.deepEqual(
    r.map((x) => x.type),
    ["nullsoft", "wix"],
  );
  assert(r.every((x) => x.arch === "x64" && x.match === 1 && !x.signatureUnknown));
  assert.deepEqual(
    w.wingetInstallerRows(p, loc, { ...target, publisher: "VideoLAN impostor" }),
    [],
  );
});
test("automatic exact case resolution and cache TTL expiry", async () => {
  const s = storage(),
    auto = { ...target, family: family.toLowerCase(), publisher: "", title: "" };
  let calls = 0;
  const get = async (url) => {
    calls++;
    if (url.endsWith("git/ref/heads/master")) return fixture(url);
    if (url.endsWith(".installer.yaml")) return { status: 200, text: yaml };
    const path = url.split("/contents/")[1]?.split("?")[0];
    const dir = (name, path) => ({ name, path, type: "dir" });
    const listings = {
      "manifests/e": [dir("Example", "manifests/e/Example")],
      "manifests/e/Example": [dir("App", "manifests/e/Example/App")],
      "manifests/e/Example/App": [dir("2.0", "manifests/e/Example/App/2.0")],
    };
    return listings[path]
      ? { status: 200, text: JSON.stringify(listings[path]) }
      : { status: 404, text: "" };
  };
  const first = await w.lookupWinget(auto, "", get, s, () => 1000);
  assert.equal(first.rows.length, 2);
  assert(calls <= 16);
  const n = calls;
  assert.equal((await w.lookupWinget(auto, "", get, s, () => 2000)).cached, true);
  assert.equal(calls, n);
  assert.equal(
    (await w.lookupWinget(auto, "", get, s, () => 1000 + 8 * 3600 * 1000)).cached,
    false,
  );
  assert(calls > n);
});

test("Winget URL validation rejects alternate repository, encoded paths, credentials and other API endpoints", () => {
  const sha = "a".repeat(40),
    prefix = "https://api.github.com/repos/microsoft/winget-pkgs/";
  for (const url of [
    "https://api.github.com/user",
    prefix + "issues",
    prefix + "contents/manifests/m?ref=master",
    "https://api.github.com/repos/microsoft/other/git/ref/heads/master",
    "https://raw.githubusercontent.com/other/winget-pkgs/" +
      sha +
      "/manifests/m/Microsoft/App/1.0/Microsoft.App.installer.yaml",
    "https://raw.githubusercontent.com/microsoft/winget-pkgs/" +
      sha +
      "/manifests/m/%2e%2e/evil.yaml",
    "https://api.github.com@evil.example/repos/microsoft/winget-pkgs/git/ref/heads/master",
    prefix + "git/ref/heads/master?x=1",
    prefix + "git/ref/heads/master#x",
    prefix + "contents/manifests/m/%2Fsecret?ref=" + sha,
  ])
    assert.equal(w.wingetEndpoint(url), false, url);
});
