export function isProjectBodyPath(projectFolder: string, path: string): boolean {
  const prefix = `${projectFolder.replace(/\/+$/, "")}/`;
  if (!path.startsWith(prefix)) return false;
  const relative = path.slice(prefix.length);
  return !relative.split("/").includes("_tasks");
}
