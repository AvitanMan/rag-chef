import { catalogReadService } from "./catalog-read-service";

export async function loadPlanCatalog() {
  const catalog = await catalogReadService.list(1000, { forKitchen: true });
  return {
    recipes: catalog.map(row => row.recipe),
    metadataByRecipeId: Object.fromEntries(catalog.flatMap(row => row.metadata ? [[row.recipe.id, row.metadata]] : [])),
    contentHashesByRecipeId: Object.fromEntries(catalog.map(row => [row.recipe.id, row.contentHash])),
  };
}
