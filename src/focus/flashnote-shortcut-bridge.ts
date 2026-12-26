import { normalizeGlobalShortcut, type GlobalFlashnoteShortcutController } from '../actions/global-flashnote-shortcut';

export interface FlashnoteShortcutConfig { enabled: boolean; accelerator: string; }
export interface FlashnoteShortcutPort {
  getStatus(): FlashnoteShortcutConfig & { supported: boolean; registered: boolean };
  update(patch: Partial<FlashnoteShortcutConfig>): Promise<boolean>;
  drain(): Promise<void>;
  dispose(): Promise<void>;
}

export function createFlashnoteShortcutBridge(host: {
  controller(): GlobalFlashnoteShortcutController;
  read(): FlashnoteShortcutConfig;
  apply(value: FlashnoteShortcutConfig): void;
  persist(): Promise<void>;
  invoke(): void;
}): FlashnoteShortcutPort {
  let queue = Promise.resolve();
  let stopped = false;
  return {
    getStatus: () => ({ ...host.read(), supported: host.controller().supported, registered: host.controller().registered }),
    update(patch) {
      if (stopped) return Promise.resolve(false);
      const captured = { ...patch };
      const operation = queue.then(async () => {
        if (stopped) return false;
        const previous = host.read(), controller = host.controller();
        // The original unbound preference can only be restored together with explicit disablement.
        const clear = captured.enabled === false && captured.accelerator === '';
        const accelerator = clear ? '' : normalizeGlobalShortcut(captured.accelerator ?? previous.accelerator);
        if (accelerator == null || !clear && !accelerator || captured.enabled !== undefined && typeof captured.enabled !== 'boolean') return false;
        const next = { enabled: captured.enabled ?? previous.enabled, accelerator };
        const oldRegistration = controller.registered ? controller.accelerator : null;
        if (next.enabled && !controller.enable(next.accelerator, () => host.invoke()).ok) return false;
        if (!next.enabled) controller.disable();
        host.apply(next);
        try { await host.persist(); return true; }
        catch (error) {
          host.apply(previous);
          if (oldRegistration) {
            if (!controller.enable(oldRegistration, () => host.invoke()).ok) throw new Error('闪念快捷键保存失败且原注册恢复失败', { cause: error });
          } else controller.disable();
          return false;
        }
      });
      queue = operation.then(() => {}, () => {});
      return operation;
    },
    drain: () => queue,
    dispose() { stopped = true; return queue.then(() => { host.controller().disable(); }); },
  };
}
