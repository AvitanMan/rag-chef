# RAG Chef kitchen notebook

RAG Chef helps a household choose dinner from its pantry, shop for what is missing, and cook from the original instructions. The visual system puts the dish, ingredient, or current step at the beginning of the reading order.

## Paper and typography

The shared light and dark values live in `app/tokens.css`. In light mode, use a cream workspace, warm paper fields, and charcoal ink. In dark mode, use a charcoal workspace, lighter graphite fields, and warm cream ink. Separate records with fine neutral rules.

Fill primary actions with deep copper in light mode and soft copper in dark mode. Mark the current destination with a copper rule on a neutral selected surface. Keep checkmarks visible for selected ingredients and bought items. Pair amber with explicit text for warnings, measured shortages, and amounts to review.

Use the existing serif for dish names, dates, and headings, and the sans serif for actions, fields, and explanations. Set working text at 16px and secondary text at 14px. Use tabular numerals for quantities. Recipe photos come from the recipe record. When one is absent, the dish opens with its name.

## Screen composition

- Chef opens with the dinner request or saved meal. Pantry context sits in the margin on desktop and follows the decision on phones.
- Recipes form a ruled index. Place the pantry evidence before the choice. Distinguish measured shortages from ingredient-name matches.
- Pantry aligns ingredient, storage, and amount. Secondary batch work lives under Details and Manage.
- Plan features today above the chronological agenda. Shopping pairs checkboxes and amounts with their dinner or week context.
- Cooking gives the current source instruction the largest type and keeps step controls in reach. Settings and first-run forms use a narrower reading measure.

## Controls and navigation

Keep the desktop rail and labeled bottom navigation. Place the current destination’s rule on the leading edge in the rail and the top edge in the bottom bar. Give keyboard focus an immediate outline around the whole control, using a light outline on the Cooking header. Allow 44px for touch actions. Place related details under the control or entry they explain. Use the compact control radius on buttons and fields. Reserve elevation for overlays and sticky controls above scrolling content.

Keep motion brief and respect reduced motion. The layout and reading order communicate changes without animation.
