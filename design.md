# RAG Chef kitchen notebook

RAG Chef helps a household choose dinner from its pantry, shop for what is missing, and cook from the original instructions. The visual system puts the dish, ingredient, or current step at the beginning of the reading order.

## Paper and typography

The shared light and dark values live in `app/tokens.css`. Use cream for the workspace, paper for an editable surface, and fine rules between records. Forest green identifies the current destination or selection. Paprika identifies the primary action. Warnings have their own background and readable text in both themes.

Use the existing serif for dish names, dates, and headings, and the sans serif for actions, fields, and explanations. Set working text at 16px and secondary text at 14px. Use tabular numerals for quantities. Recipe photos come from the recipe record. When one is absent, the dish opens with its name.

## Screen composition

- Chef opens with the dinner request or saved meal. Pantry context sits in the margin on desktop and follows the decision on phones.
- Recipes form a ruled index. Place the pantry evidence before the choice. Distinguish measured shortages from ingredient-name matches.
- Pantry aligns ingredient, storage, and amount. Secondary batch work lives under Details and Manage.
- Plan features today above the chronological agenda. Shopping pairs checkboxes and amounts with their dinner or week context.
- Cooking gives the current source instruction the largest type and keeps step controls in reach. Settings and first-run forms use a narrower reading measure.

## Controls and navigation

Keep the desktop rail and labeled bottom navigation. Give keyboard focus an immediate outline and allow 44px for touch actions. Place related details under the control or entry they explain. Use the compact control radius on buttons and fields. Reserve elevation for overlays and sticky controls above scrolling content.

Keep motion brief and respect reduced motion. The layout and reading order communicate changes without animation.
