/** Bound native I/O and settle active reads before returning or throwing. */
export async function readEvidenceInParallel<T, R>(values: readonly T[], action: (value: T) => Promise<R>, slots = 8): Promise<R[]> {
  const output: R[] = new Array<R>(values.length);
  let next = 0, failed = false;
  const read = async () => {
    while (!failed && next < values.length) {
      const index = next++;
      try { output[index] = await action(values[index]); }
      catch (error) { failed = true; throw error; }
    }
  };
  // A slow file must not stall the next read when other slots are idle.
  const readers = await Promise.allSettled(Array.from({ length: Math.min(slots, values.length) }, read));
  for (const result of readers) if (result.status === 'rejected') throw result.reason;
  return output;
}
