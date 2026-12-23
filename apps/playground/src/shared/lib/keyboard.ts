const TEXT_ENTRY = 'textarea, select, [contenteditable]:not([contenteditable=false])';
const NOT_TEXT = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'color',
  'file',
]);
// Controls that move with the arrow keys themselves.
const ARROW_CONTROLS = '[role=slider], [role=radiogroup], input[type=radio], [role=listbox]';

/**
 * Whether the focused element should get this key rather than a global shortcut: anything
 * typed into a text field, arrows in sliders and radio groups, and everything inside a dialog.
 * Toggles and switches keep focus after a click, so they deliberately do not block shortcuts.
 */
export function focusOwnsKey(event: KeyboardEvent): boolean {
  const t = event.target;
  if (!(t instanceof Element)) return false;
  if (t instanceof HTMLInputElement && !NOT_TEXT.has(t.type)) return true;
  if (t.closest(TEXT_ENTRY) || t.closest('[role=dialog]')) return true;
  return event.key.startsWith('Arrow') && !!t.closest(ARROW_CONTROLS);
}
