export interface InlineFlashnoteCaptureHandlers<TContext> {
  write: (value: string) => Promise<void> | void;
  fallback: (context: TContext, value: string, error: unknown) => Promise<void> | void;
  restore: (context: TContext) => Promise<void> | void;
}

export async function commitInlineFlashnote<TContext>(
  rawValue: string,
  context: TContext,
  handlers: InlineFlashnoteCaptureHandlers<TContext>
): Promise<"blank" | "written" | "fallback"> {
  const value = rawValue.trim();
  if (!value) {
    await handlers.restore(context);
    return "blank";
  }
  try {
    await handlers.write(value);
    await handlers.restore(context);
    return "written";
  } catch (error) {
    await handlers.fallback(context, value, error);
    return "fallback";
  }
}
