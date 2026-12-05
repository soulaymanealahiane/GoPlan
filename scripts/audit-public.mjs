import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
export const excluded = new Set([
  ".git",
  ".env",
  ".sites-runtime",
  ".openai",
  "node_modules",
  "android",
  "dist",
  "GoPlan Operations.url",
  "scripts/build-android.py",
  "scripts/package-deploy.py",
  "LAUNCH.md",
]);
export function publicFiles(root, rel = "") {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, rel), {
    withFileTypes: true,
  })) {
    const name = rel ? rel + "/" + entry.name : entry.name;
    if (
      excluded.has(name) ||
      (entry.name.startsWith(".env.") && entry.name !== ".env.example") ||
      /\.(?:sqlite(?:-.*)?|db|log|jks|keystore|p12|pem|apk|zip|tar\.gz)$/i.test(
        name,
      )
    )
      continue;
    if (entry.isSymbolicLink())
      throw Error("Symlinks need manual review: " + name);
    if (entry.isDirectory()) out.push(...publicFiles(root, name));
    else out.push(name);
  }
  return out;
}
export function scan(root, files) {
  const issues = [];
  for (const file of files) {
    const bytes = fs.readFileSync(path.join(root, file));
    if (bytes.includes(0) || /\.(png|jpg|jpeg|ico)$/i.test(file)) continue;
    const s = bytes.toString("utf8");
    const patterns = [
      [
        "TypeSafe key assignment",
        /(?:TYPESAFE_API_KEY|JEV_API_KEY)\s*[:=]\s*['"]?[A-Za-z0-9_-]{25,}/,
      ],
      ["Groq key", /\bgsk_[A-Za-z0-9]{25,}/],
      ["OpenAI key", /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{25,}/],
      [
        "GitHub token",
        /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/,
      ],
      ["private key", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
      ["Resend key", /\bre_[A-Za-z0-9_]{25,}/],
      ["Supabase secret", /\bsb_secret_[A-Za-z0-9_-]{20,}/],
    ];
    for (const [kind, re] of patterns)
      if (re.test(s)) issues.push({ file, kind });
  }
  return issues;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = path.resolve(import.meta.dirname, ".."),
    files = publicFiles(root),
    issues = scan(root, files);
  if (issues.length) {
    console.error(JSON.stringify(issues, null, 2));
    process.exitCode = 1;
  } else
    console.log(
      `Scanned ${files.length} candidate public files: no known secret patterns. This heuristic does not replace history review or provider secret scanning.`,
    );
}
