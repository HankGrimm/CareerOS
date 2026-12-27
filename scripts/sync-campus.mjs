import { existsSync } from "node:fs";
import { syncCampus } from "../src/lib/campus-sync.mjs";

for (const name of [".env.local", ".env"]) {
  if (existsSync(name) && process.loadEnvFile) process.loadEnvFile(name);
}

try {
  const result = await syncCampus();
  if (!result) {
    console.log("Another campus sync is already running.");
  } else {
    for (const item of result.sync.sources) {
      console.log(item.name, item.ok ? "OK" : "UNAVAILABLE", item.count, item.lastSuccessAt ?? "no cache");
    }
    console.log("Campus catalog:", result.records.length, "records. Data through", result.preparedAt);
    if (result.sync.sources.some((s) => !s.ok)) process.exitCode = 1;
  }
} catch (error) {
  console.error("Campus sync failed:", error.code ?? error.message);
  process.exitCode = 1;
}
