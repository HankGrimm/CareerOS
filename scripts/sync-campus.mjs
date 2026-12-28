import { spawnSync } from "node:child_process";

const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: "inherit", shell: false });
  if (result.status) process.exit(result.status ?? 1);
};

run("python", ["scripts/fetch-potato-sheet.py", "data/campus/potato.raw.csv"]);
run("python", ["scripts/apply-potato-csv.py", "data/campus/potato.raw.csv", "data/campus/current.json"]);
