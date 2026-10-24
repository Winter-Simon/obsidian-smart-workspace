import { packagePlugin, verifyPackagedRelease } from "./release-utils.mjs";

const result = await packagePlugin();
await verifyPackagedRelease(result);
console.log(`Packaged Smart WorkSpace ${result.version}`);
console.log(`Directory: ${result.packageDirectory}`);
console.log(`ZIP: ${result.zipPath}`);
