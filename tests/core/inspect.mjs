// Inspect the runtime's actual Core tool schema without dispatching a Manager.
import { writeFileSync } from "node:fs";
export default function inspect(pi) {
  pi.registerCommand("lab-schema", {
    description: "Save only the active coordinator role types",
    handler: async () => {
      if (!pi.getActiveTools().includes("start_coordinator")) throw Error("No active Chief");
      const tool = pi.getAllTools().find(t => t.name === "start_coordinator");
      writeFileSync("/tmp/core-role.json", JSON.stringify(tool.parameters.properties.role));
    },
  });
}
