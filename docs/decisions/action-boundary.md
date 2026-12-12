# One action boundary in the extension (issue #466, S19)

## Decision

The extension checks the live element before every write: typing, ticking, choosing or pressing. That check is `CcActionGuard` (`packages/cc-executor/src/action-guard.ts`). Each route calls it:

- popup Fill and MCP `fill_form`, through `install-sequential.ts`;
- `ag-ui-loop.ts`;
- MCP `click`, through `click-control.ts`;
- MCP `mouse_click` and `keyboard`, through `pointer-keys.ts`.

The guard refuses these controls whatever the caller says about them:

- CAPTCHA, OTP, password and file boxes;
- declaration and consent checkboxes;
- final submit and payment buttons.

## Why

Before this change, profile Fill and MCP `fill_form` had different gates. `fill_form` only regex-skipped the label the caller supplied. The live tests (#466) showed what got through:

- the IBPS "Security Code" CAPTCHA (F40);
- the UKSSSC "I have verified … and wish to submit" declaration (F41);
- password boxes of `type="text"` (F42).

A rule that trusts the caller's field description can be bypassed by any new route. So the element's own attributes and labels decide.

## Declarations are never ticked (owner decision D3)

The customer must read and tick a declaration themselves, so the extension never ticks one. The server pipeline already answers them with `ask`. This replaces any idea of consent auto-tick.

## Not in scope

- The guard does not decide whether a Next or Save button should be pressed. That remains the planner's or operator's choice.
- The guard is a safety net. It is not a replacement for the extractor's `humanGate` and `fillMode`, which still tell the planner what to skip.
