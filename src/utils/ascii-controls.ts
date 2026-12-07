export function isC0(character: string): boolean {
  return character.charCodeAt(0) < 32;
}

export function isAsciiControl(character: string): boolean {
  return isC0(character) || character.charCodeAt(0) === 127;
}

export function normalizeHeaderControls(value: string): string {
  let result = "";
  let inControlRun = false;
  for (const character of value) {
    if (isAsciiControl(character)) {
      if (!inControlRun) result += " ";
      inControlRun = true;
    } else {
      result += character;
      inControlRun = false;
    }
  }
  return result;
}
