import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const machineGuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

export function windowsMachineFailureDomain(machineGuid) {
  if (typeof machineGuid !== 'string' || !machineGuidPattern.test(machineGuid))
    throw Error('Q2A_WINDOWS_MACHINE_GUID_INVALID');
  return 'windows-local-' + createHash('sha256')
    .update('SmartWorkSpace/WindowsMachineGuid/' + machineGuid.toLowerCase())
    .digest('hex').slice(0, 24);
}

export function readWindowsMachineFailureDomain() {
  if (process.platform !== 'win32' || !process.env.SystemRoot)
    throw Error('Q2A_WINDOWS_MACHINE_ID_UNAVAILABLE');
  const registryExe = join(process.env.SystemRoot, 'System32', 'reg.exe');
  const output = execFileSync(registryExe, [
    'query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid',
  ], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  const match = /\bMachineGuid\s+REG_SZ\s+([0-9a-f-]{36})\b/iu.exec(output);
  if (!match) throw Error('Q2A_WINDOWS_MACHINE_GUID_UNAVAILABLE');
  return windowsMachineFailureDomain(match[1]);
}
