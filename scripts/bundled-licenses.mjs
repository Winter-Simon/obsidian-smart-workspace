import { readFile } from 'node:fs/promises';

export async function bundledLicenses(results) {
  const packages = new Set();
  for (const result of results) {
    for (const file of Object.keys(result.metafile.inputs)) {
      const match = /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file);
      if (match) packages.add(match[1]);
    }
  }
  const sections = [];
  for (const name of [...packages].sort()) {
    const folder = 'node_modules/' + name + '/';
    const { version } = JSON.parse(await readFile(folder + 'package.json', 'utf8'));
    const license = await readFile(folder + 'LICENSE', 'utf8');
    sections.push(name + ' ' + version + '\n\n' + license.replace(/\r\n/g, '\n').trim());
  }
  return sections.join('\n\n-----\n\n') + '\n';
}
