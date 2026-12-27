import path from "node:path";

export function campusPaths() {
  return {
    base: path.join(process.cwd(), "data", "campus", "current.json"),
    directory: path.resolve(process.env.CAMPUS_LIVE_DIR || "data/campus/live"),
  };
}
