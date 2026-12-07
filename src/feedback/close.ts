export interface CloseEvaluationInput {
  wasClosed: boolean;
  progress: number;
  guardConfirmed: boolean;
  previouslyPerfect: boolean;
}

export interface CloseEvaluation {
  shouldLockOutcome: boolean;
  perfectClose: boolean;
}

/** A close is a one-time historical transition; later clicks must not rewrite it. */
export function evaluateClose(input: CloseEvaluationInput): CloseEvaluation {
  if (input.wasClosed) return { shouldLockOutcome: false, perfectClose: input.previouslyPerfect };
  const perfectClose = input.previouslyPerfect || (input.progress >= 100 && input.guardConfirmed);
  return { shouldLockOutcome: true, perfectClose };
}
