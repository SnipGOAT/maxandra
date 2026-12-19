export type DecorationFrameMode = "paused" | "static" | "animated";

export interface DecorationFrameConditions {
  hidden: boolean;
  reducedMotion: boolean;
  disabled: boolean;
  frozen: boolean;
}

export function decorationFrameMode(conditions: DecorationFrameConditions): DecorationFrameMode {
  if (conditions.hidden || conditions.disabled || conditions.frozen) return "paused";
  return conditions.reducedMotion ? "static" : "animated";
}

export function isInteractiveDecorationTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return Boolean(target.closest("button,a,input,textarea,select,[role='button'],[role='link'],[role='slider'],[contenteditable='true'],[tabindex]:not([tabindex='-1'])"));
}
