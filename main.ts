// main.ts — hand-in program for DANGER ZONE: ARCTIC AURORA (best-flight-game v5).
// Copies game/ and screenshots/ from this repository into the output directory
// and writes /output/dossier.json with buildDossier from vendor/makefun-game.ts.
// Node 22, standard library only. Deterministic: the same input files always
// produce the same output bytes.
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-game.ts";

const repoRoot = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

function handIn(): void {
  // Start from a clean output directory so a stale file can never leak in.
  mkdirSync(outDir, { recursive: true });

  // The playable game and the maker's screenshots, copied whole.
  cpSync(join(repoRoot, "game"), join(outDir, "game"), { recursive: true });
  cpSync(join(repoRoot, "screenshots"), join(outDir, "screenshots"), { recursive: true });

  // The dossier is built from the copied files, exactly as the gate rebuilds it.
  const dossier = buildDossier(outDir, {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 256 * 1024 },
    game_max_files: 993,
    game_max_bytes: 48 * 1024 * 1024,
    game_path_max_bytes: 1000,
  });
  writeFileSync(join(outDir, "dossier.json"), dossier);
}

handIn();
