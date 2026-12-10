#!/usr/bin/env node
/**
 * Gives every outline in ./assets the same direction: outer contours
 * clockwise and holes counter-clockwise (see ./winding.ts for why).
 *
 *   pnpm orient           # rewrite ./assets
 *   pnpm orient --check   # only report, exit 1 if anything would change
 */
import fs from "node:fs";
import path from "node:path";
import chalk from "chalk";

import { ASSETS_PATH } from ".";
import { orientSvg } from "./winding";

function main() {
  const check = process.argv.includes("--check");
  let files = 0;
  let failed = 0;
  for (const weight of fs.readdirSync(ASSETS_PATH)) {
    const folder = path.join(ASSETS_PATH, weight);
    if (!fs.lstatSync(folder).isDirectory()) continue;
    for (const file of fs.readdirSync(folder)) {
      if (!file.endsWith(".svg")) continue;
      const filePath = path.join(folder, file);
      const source = fs.readFileSync(filePath, "utf-8");
      try {
        const { svg, reversed } = orientSvg(source);
        if (reversed === 0) continue;
        files++;
        if (check) {
          console.log(`${chalk.inverse.yellow(" WARN ")} ${weight}/${file}`);
        } else {
          fs.writeFileSync(filePath, svg, "utf-8");
        }
      } catch (e) {
        failed++;
        console.error(
          `${chalk.inverse.red(" FAIL ")} ${weight}/${file}: ${
            (e as Error).message
          }`
        );
      }
    }
  }
  const verb = check ? "would reorient" : "reoriented";
  console.log(
    `${chalk.inverse.green(" DONE ")} ${verb} contours in ${files} files`
  );
  if (failed > 0 || (check && files > 0)) process.exit(1);
}

main();
