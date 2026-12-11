const fs = require("node:fs"),
  crypto = require("node:crypto");
const { buildArchive } = require("../userscript/Microsoft-Store-Offline.user.js");
(async () => {
  const stub = fs.readFileSync(process.argv[2]),
    data = Buffer.from("synthetic package bytes"),
    fd = fs.openSync(process.argv[3], "w");
  try {
    await buildArchive(
      { write: async (b) => fs.writeFileSync(fd, b) },
      stub,
      [
        {
          file: "main.msix",
          sha256: crypto.createHash("sha256").update(data).digest("hex"),
          identity: "Example.App_1.0.0.0_x64__0000000000000",
          size: data.length,
        },
      ],
      () => [data],
    );
  } finally {
    fs.closeSync(fd);
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
