export function focusPlanningControl(
  ...controls: (HTMLElement | null | undefined)[]
) {
  for (const control of controls) {
    if (!control?.isConnected || control.matches(":disabled")) continue;

    control.focus({ preventScroll: true });

    if (control.ownerDocument.activeElement === control) return true;
  }

  return false;
}
