declare module "virtual:tangkee-flux-layout" {
  const markup: string;
  export default markup;
}

declare module "virtual:tangkee-flux-runtime" {
  export function startFlux(context: object): {
    actions: object;
    ready: Promise<void>;
    reload(): void;
    applyTheme(): void;
    applyPreferences(): void;
  };
}
