export function useServerFn(fn: any) {
  return fn;
}
export function createServerFn() {
  const builder = {
    validator: () => builder,
    handler: (fn: any) => async (data: any) => {
      try {
        return await fn(data);
      } catch (e) {
        console.warn("Copilot offline:", e);
        return { text: "Copilote en mode local (connexion requise pour le modèle IA distant)." };
      }
    },
  };
  return builder;
}
