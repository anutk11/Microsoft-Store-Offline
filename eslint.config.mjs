export default [
  {
    files: ["**/*.js", "**/*.cjs", "**/*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "script" },
    rules: {
      "no-dupe-args": "error",
      "no-dupe-keys": "error",
      "no-duplicate-case": "error",
      "no-unreachable": "error",
      "no-invalid-regexp": "error",
      "no-unsafe-finally": "error",
    },
  },
  { files: ["**/*.mjs"], languageOptions: { sourceType: "module" } },
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "build*/**",
      "extension-dist/**",
      "extension-fixture/**",
      "release/**",
      "candidate/**",
    ],
  },
];
