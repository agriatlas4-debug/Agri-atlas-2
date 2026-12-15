/**
 * The one box every dashboard field wears.
 *
 * Text inputs, the select trigger and any future textarea all compose this
 * string, so a field cannot drift from its neighbour: same border, radius,
 * fill, padding, weight, focus ring and disabled treatment. Size is left to
 * the container — `label.f` sets the 13px type and the grid sets the width —
 * which is how an `<Input>` and a `<Select>` already measure identically.
 *
 * The tokens do the theming: `--line`, `--bg`, `--ink`, `--leaf-2` flip with
 * the dark theme, so there is no colour to keep in sync here.
 */
export const fieldBox = [
  "min-w-0 rounded-sm border border-line bg-bg px-2.5 py-2 font-medium text-ink",
  "placeholder:text-ink-3",
  "focus:outline-2 focus:outline-offset-0 focus:outline-leaf-2",
  "disabled:cursor-not-allowed disabled:opacity-60",
].join(" ");
