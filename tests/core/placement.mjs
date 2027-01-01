// Lab-only adaptation of the checksum-pinned 0.63.0 bundle. Never install
// this in production. Keep the upstream private-directory checks intact.
import { readFileSync, writeFileSync } from "node:fs";
const path = "/opt/pi/node_modules/pi-herdsman/dist/index.js";
const source = readFileSync(path, "utf8");
const before = 'const root2 = join20(dataRoot, "worktrees");';
if (source.split(before).length !== 2) throw Error("Recheck upstream worktree placement");
const after = `
        const primary = localScope.checkoutPath;
        if (primary !== "/workspace/alpha" || realpathSync21.native(primary) !== primary ||
            !/^[a-zA-Z0-9_-]+$/.test(assignment.id))
          throw Error("Not the synthetic Core assignment");
        const root2 = join20(primary, ".worktrees");`;
writeFileSync(path, source.replace(before, after));
