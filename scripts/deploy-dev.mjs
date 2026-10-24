import { resolve } from "node:path";
import { deployPlugin, resolveDeployTarget } from "./release-utils.mjs";

// Development deployment intentionally copies the freshly built runtime directly
// from the source root. It must not call packagePlugin(), which would rewrite the
// versioned archive for the current release.
const root = resolve(import.meta.dirname, "..");
const target = resolveDeployTarget();
const result = await deployPlugin(root, target);
console.log(`Deployed development build Smart WorkSpace ${result.version}: ${result.target}`);
