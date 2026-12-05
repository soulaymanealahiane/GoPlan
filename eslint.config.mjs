import globals from "globals";

export default [
  {
    ignores: [
      "dist/**",
      ".sites-runtime/**",
      "node_modules/**",
      "src/academic-data.js",
      "src/guided-data.js",
      "src/opportunities.js",
    ],
  },
  {
    files: ["**/*.{js,mjs}"],
    rules: {
      "no-dupe-args": "error",
      "no-unreachable": "error",
      "valid-typeof": "error",
    },
  },
  {
    files: ["src/**/*.js", "admin/**/*.js"],
    languageOptions: { globals: { ...globals.browser } },
    rules: { "no-undef": "error" },
  },
  {
    files: [
      "server/**/*.mjs",
      "scripts/**/*.mjs",
      "tests/**/*.mjs",
      "server.mjs",
    ],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: { "no-undef": "error" },
  },
];
