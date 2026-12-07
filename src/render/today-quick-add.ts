/** Serializes rapid Today creation without turning UI previews into task facts.
 * Only the supplied Owner writer may create a task and return its stable ID.
 */
export class TodayQuickAddQueue<T> {
  private tail: Promise<void> = Promise.resolve();
  private outstanding = 0;
  private readonly create: (title: string) => Promise<T>;
  constructor(create: (title: string) => Promise<T>) { this.create = create; }
  get pending(): number { return this.outstanding; }
  enqueue(title: string): Promise<T> {
    const value = title.trim();
    if (!value) return Promise.reject(new Error("任务名称不能为空"));
    this.outstanding++;
    const current = this.tail.then(() => this.create(value));
    this.tail = current.then(() => undefined, () => undefined);
    return current.finally(() => { this.outstanding--; });
  }
}
