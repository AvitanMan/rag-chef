---
name: ragchef-mobile-accessibility
description: Review one RAG Chef phone workflow for keyboard, screen-reader, focus, contrast or sticky-navigation barriers. Use when a cook cannot reach, read or tell what changed in Pantry, Shopping or Cooking.
---

# Can the cook finish the task?

Pick one transition, not every page. A useful starting case is **saved dinner → Shop for this dinner**: can the cook tell which meal the list belongs to, distinguish it from the whole week, and reach the first item? The [previous UI review](../../../docs/ui-improvement-plan.md) records a fix for arriving scrolled down. It is a regression case, not evidence that the bug still exists.

## Reproduce with a disposable kitchen

From the project root, with dependencies and Chromium available:

```sh
pnpm test:e2e --project=mobile tests/browser/e2e/dinner-shopping.spec.ts -g 'entering shopping from a scrolled dinner'
```

The [shopping arrival case](../../../tests/browser/e2e/dinner-shopping.spec.ts) exercises click, tap and keyboard at 320 × 568 and 390 × 844. It captures focus, settled bounds and screenshots. Use this runner rather than a personal kitchen on port 3000. For a different task, start with the closest case: [navigation and contrast](../../../tests/browser/e2e/navigation-accessibility.spec.ts) or [finishing a dinner](../../../tests/browser/e2e/dinner-completion-layout.spec.ts).

## Observe the barrier before choosing a fix

- **Keyboard:** Tab and Shift+Tab through the decision, activate the control, then go back or cancel. Where did focus land? Is the focus ring visible above the fixed navigation? Measure the arrival *before* a test click or scroll brings a hidden control into view. For dialogs, check that focus stays inside while open and returns to a useful place on close; use the existing [Modal](../../../app/components/Modal.tsx).
- **Meaning:** Inspect the rendered name, role and state. For Shopping, a checkbox needs the item and amount, and its checked state must be distinguishable without color. Check the meal heading and which scope is selected. With a screen reader available, navigate by headings and controls and note what was actually announced; an accessibility-tree snapshot is not a listening test.
- **Layout and contrast:** Check light and dark, narrow width, and zoomed text. Use the [design guide](../../../design.md): 44px touch targets, persistent focus and text for warnings. Check normal text at 4.5:1 and the focus indicator at 3:1 against the adjacent surface. A target matching the design size can still be hidden behind a sticky footer; check its bounds and hit area.

Prioritize anything that prevents an action or leads to buying or deducting the wrong amount. For a verified barrier, identify its component and the smallest regression assertion that would catch it. If fixing it, rerun the same fixture, input method and viewport; recheck desktop if shared navigation or styles changed.

Report **task blocked → observed behavior vs. expected → device/input/theme → evidence → fix or next check**. Distinguish mobile Chromium emulation, a physical phone and an actual screen-reader session. If you only read code, report a hypothesis; neither a passing browser test nor a Lighthouse score establishes WCAG conformance.

Adapted from the evidence-led audit in [Addy Osmani’s accessibility skill](https://github.com/addyosmani/web-quality-skills/blob/afa8da942115f2961fdbfa80807ea0b232ff6c00/skills/accessibility/SKILL.md) ([MIT notice](LICENSE)).
