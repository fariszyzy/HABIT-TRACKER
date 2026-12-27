export function dismissOnEscape(event: KeyboardEvent, onDismiss: () => void) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  event.preventDefault();
  onDismiss();
}
