# StorePack Offline — installation guide

Independent project; not affiliated with or endorsed by Microsoft. This package contains one standalone Tampermonkey userscript for compatible Microsoft Store applications. It does not contain any Microsoft Store app packages. No separate helper or server is required.

CI previews include `preview-<12 commit digits>` in each ZIP name. Check the full source commit, run ID and channel in `build-info.json` against the same workflow run. A PR build can identify a temporary merge commit. Use the branch push build for the exact branch commit.

## Install and use

1. Extract this ZIP. Check the SHA-256 of Microsoft-Store-Offline.user.js against SHA256SUMS.txt, using `Get-FileHash -Algorithm SHA256 -LiteralPath .\Microsoft-Store-Offline.user.js` in PowerShell. Compare the ZIP itself to the separately downloaded SHA256SUMS.txt from the same CI artifact. Hashes are integrity checks, not a publisher signature.
2. Install Tampermonkey in Chrome or Edge from its official distribution. Import the included .user.js file into Tampermonkey. Do not import the raw repository source, which lacks the native engines.
3. Open a product page at https://apps.microsoft.com/. Use the StorePack Offline panel. Disable the old Microsoft Store Offline userscript if upgrading, to prevent duplicate panels. The script selects the current Windows architecture using local browser hints when available. Verify the displayed target; use advanced settings to override it for another computer. Select the target Windows version and market, then discover packages and resolve dependencies. Browser hints can be incomplete or affected by emulation; the default is x64 when uncertain.
4. Keep HTTPS as the default. If necessary, you may explicitly allow the original Microsoft HTTP payload URL with authenticated SHA-256 metadata. HTTP is not confidential or authenticated transport. Metadata requests still use verified TLS.
5. When the package plan is ready, choose where to save the EXE. Wait for the completion message. The default Range downloader is recommended for initial acceptance; streaming is optional and still needs real Tampermonkey field tests.
6. Transfer the generated EXE to the intended Windows computer. Only execute a file whose source you trust. The installer shows package details and requests consent; Windows still checks package trust, licensing and policy. Do not disable Defender, SmartScreen, certificate verification or system policy.

## What is verified and what is not

Per-monitor DPI awareness and expanded market profiles require physical-device and live-market acceptance. Win32 hashes are catalog metadata, not verification of downloaded files. The CI build validates the production native binaries, resources, archive reader/writer, CLI behavior and embedded stub byte-for-byte round trip. The ARM64 binary is cross-compiled; actual ARM64 execution and deployment are not verified. The x86 runtime smoke test runs on x64 Windows. The outer generated EXE is unsigned. A SHA-256 match does not establish who signed an executable.

Real Windows CI has preflighted Store archives for Calculator, Paint and Media Player, without deploying them. A user reported successful Calculator installation with already installed frameworks on an older version. Clean desktop deployment with missing frameworks, disconnected app launch, real browser streaming/cancellation, and manual Hebrew/English GUI acceptance are still release gates. Windows may require additional resources, app services or licenses. Encrypted packages are unsupported, and original Win32 installer links are not repackaged. Host runtime dependencies and separately delivered resource/language packages are not generally resolved. Linux FE3 certificate validation has failed in diagnostic runs; TLS validation remains enabled.

## עברית — התחלה מהירה

שם חבילת בדיקה כולל את המילה `preview` ואת 12 התווים הראשונים של מזהה הקומיט. השוו את המזהה המלא ואת מספר הריצה שבקובץ `build-info.json` לריצת הבנייה שממנה הורדתם את הקובץ. לבדיקת הקומיט המדויק בענף בחרו בריצת `push`.

StorePack Offline הוא פרויקט עצמאי שאינו מוצר רשמי של Microsoft. אם מותקנת גרסת הסקריפט הקודמת בשם Microsoft Store Offline, השביתו אותה לפני ייבוא הגרסה החדשה.

- חלצו את ה-ZIP ובדקו את SHA-256 של הסקריפט מול הקובץ המצורף. אין זו חתימה דיגיטלית.
- התקינו Tampermonkey ב-Chrome או Edge וייבאו את הקובץ Microsoft-Store-Offline.user.js מתוך החבילה.
- פתחו דף אפליקציה בחנות Microsoft, ודאו שארכיטקטורת היעד שמוצגת מתאימה למחשב שבו תתקינו. ברירת המחדל נבחרת אוטומטית; אם הזיהוי חסר או שמדובר במחשב אחר, ניתן לשנות בהגדרות. בחרו גרסת Windows ואתרו את החבילות והתלויות.
- אפשרו HTTP מקורי רק אם אתם מסכימים במפורש לכך. אימות הגיבוב והמטא-דאטה נותר חובה.
- שמרו את המתקין והעבירו אותו למחשב היעד. הפעילו רק קובץ ממקור שאתם סומכים עליו. אין לכבות הגנות אבטחה.
- זו גרסת מועמדת להפצה, לא גרסה יציבה. לא כל אפליקציה תעבוד ללא אינטרנט.

## Diagnostics

`build-info.json` identifies the source commit, workflow run, script SHA-256, architectures and embedded engine hashes. Report the source commit and the relevant sanitized error. Do not share cookies, signed download URLs, account tokens, or private paths.

Repository: https://github.com/anutk11/Microsoft-Store-Offline

## Bundle resource option (0.5.45)

For an original signed app bundle, the graphical consent dialog offers an unchecked option to install all languages and display resources included in the bundle. The standard Windows applicability selection remains the default. Selecting the option uses Windows DeploymentOptions.InstallAllResources and may use more disk space; it does not download missing files or override signing/licensing policy. Standard CLI deployment retains the default behavior; the explicit bundle-only --cli-all-resources option is available for acceptance testing and still requires INSTALL consent. Independently delivered resource packages are still inventory-only; they are not passed as framework dependencies. This option needs a real offline bundle deployment and registration check.

בחבילות Bundle ניתן לסמן בחלון ההתקנה התקנת כל השפות ומשאבי התצוגה הכלולים בחבילה. האפשרות כבויה כברירת מחדל, ו-Windows ממשיך לבדוק חתימות ורישוי. חבילות משאבים חיצוניות עדיין אינן מותקנות במסלול זה.

## Public release downloads

Use https://github.com/anutk11/Microsoft-Store-Offline/releases for tagged releases; assets are public and do not require signing in. Until a tag has been published, CI artifacts remain the preview download route. Verify `SHA256SUMS.txt` against the downloaded assets. Do not treat an RC as a stable release.

עברית: קובצי Releases זמינים להורדה ללא חשבון GitHub לאחר פרסום תג. לפני השימוש בדקו SHA-256; גרסת RC אינה גרסה יציבה.
