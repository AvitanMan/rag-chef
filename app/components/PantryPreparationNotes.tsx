import type { PantryRecipeFit } from "../lib/pantry-recipe-fit";

export function PantryPreparationNotes({ preparations = [], chickpeaChoices }: Pick<PantryRecipeFit, "preparations" | "chickpeaChoices">) {
  const fruits = [...new Set(preparations.map(item => item.fruit))];
  return <>{Boolean(chickpeaChoices?.length) && <p className="quantity-note">Choose which form of chickpeas to use when you save this dinner.</p>}{fruits.map(fruit => {
    const parts = preparations.filter(item => item.fruit === fruit).map(item => item.part);
    const action = parts.includes("juice") && parts.includes("zest") ? `Zest your ${fruit}s before squeezing them for juice.`
      : parts.includes("juice") ? `You can squeeze your ${fruit}s for juice.` : `You can grate the zest from your ${fruit}s.`;
    return <p className="quantity-note" key={fruit}>{action}</p>;
  })}</>;
}
