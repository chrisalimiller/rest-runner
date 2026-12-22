/**
 * An accessible name that starts with the text on screen, so voice control can say what it sees.
 * `name` says what the control is when the visible text does not; `notes` add state.
 */
export function nameFromVisible(visible: string, name: string, ...notes: string[]): string {
  return [visible, name === visible ? "" : name, ...notes].filter(Boolean).join(", ");
}
