import { resolve } from "node:path";
import { deployPlugin, resolveDeployTarget } from "./release-utils.mjs";

const root = resolve(import.meta.dirname, "..");
const source = resolve(root, "dist", "smart-workspace");
const target = resolveDeployTarget();
const result = await deployPlugin(source, target);
console.log(`Deployed Smart WorkSpace ${result.version}: ${result.target}`);
