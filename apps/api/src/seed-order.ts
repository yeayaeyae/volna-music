/** Порядок наполнения на старте: Jamendo (быстро) -> жанры/админ -> демо-каталог (медленно). */
export interface SeedSteps {
  hasJamendoKey: boolean;
  jamendo: () => Promise<unknown>;
  safeSeeds: () => Promise<void>;
  demo: () => Promise<void>;
}

export async function runSeedSteps(steps: SeedSteps): Promise<void> {
  if (steps.hasJamendoKey) await steps.jamendo();
  await steps.safeSeeds();
  await steps.demo();
}
