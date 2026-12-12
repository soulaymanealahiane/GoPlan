// Explicit paid evaluation. Uses the deployed Worker's existing provider keys.
// The only input is a short-lived measurement token, read without terminal echo.
// Never supply provider credentials. The output contains synthetic usage only.
import fs from "node:fs";
import path from "node:path";
const output = path.resolve(
  process.env.GOPLAN_COST_REPORT ||
    `.sites-runtime/cost-measurement-${new Date().toISOString().slice(0, 10)}.json`,
);
fs.mkdirSync(path.dirname(output), { recursive: true });
const report = fs.existsSync(output)
  ? JSON.parse(fs.readFileSync(output, "utf8"))
  : {
      synthetic: true,
      generatedAt: new Date().toISOString(),
      sourceCommit: process.env.GOPLAN_SOURCE_COMMIT || null,
      url: "https://planwithgoplan.com",
      package:
        "Five initial stages, one edit per stage, one broad global change (router plus four rebuild requests)",
      samples: [],
    };
process.stdout.write(
  "Ready for temporary measurement token on stdin (input is hidden).\n",
);
if (!process.stdin.isTTY)
  throw Error("Use a terminal so token input stays hidden.");
process.stdin.setRawMode(true);
process.stdin.resume();
const token = await new Promise((resolve, reject) => {
  let value = "";
  const read = (chunk) => {
    const text = chunk.toString();
    if (text.includes("\u0003")) {
      process.stdin.off("data", read);
      reject(Error("Cancelled."));
      return;
    }
    value += text;
    if (/[\r\n]/.test(value)) {
      process.stdin.off("data", read);
      resolve(value.trim());
    }
  };
  process.stdin.on("data", read);
});
process.stdin.setRawMode(false);
process.stdin.pause();
for (const fixture of ["software", "business"]) {
  for (let index = 0; index < 15; index++) {
    if (report.samples.some((s) => s.fixture === fixture && s.index === index))
      continue;
    let sample;
    // A repeated HTTP request can only retrieve the same durable receipt. It
    // cannot purchase a duplicate generation, even after a gateway disconnect.
    for (let attempt = 0; attempt < 4 && !sample; attempt++) {
      try {
        const response = await fetch(report.url + "/api/internal/cost-sample", {
          method: "POST",
          signal: AbortSignal.timeout(210000),
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ fixture, index }),
        });
        const value = await response.json();
        if (response.ok) sample = value;
        else if (response.status !== 409 && response.status < 500)
          throw Object.assign(Error(JSON.stringify(value)), { stop: true });
      } catch (error) {
        if (error.stop) throw error;
      }
      if (!sample) await new Promise((resolve) => setTimeout(resolve, 10000));
    }
    if (!sample)
      throw Error(
        `Sample ${fixture}:${index} has no completed receipt. Resume this script; do not create another run.`,
      );
    if (report.run && report.run !== sample.run)
      throw Error(
        "This report belongs to a different measurement run. Use a new report path.",
      );
    report.run = sample.run;
    report.samples.push(sample);
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
    console.log(
      JSON.stringify({
        fixture,
        index,
        stage: sample.stage,
        outcome: sample.outcome,
        durationMs: sample.durationMs,
        providerCalls: sample.providerCalls.length,
        result: sample.result,
        error: sample.error,
      }),
    );
  }
}
console.log("Completed 30 synthetic request samples. Report: " + output);
