/** What a code handler may know about the thread that invoked it. No filesystem paths. */
export interface PluginInvocationContext {
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly projectName: string | null;
}

export interface PluginContext {
  readonly plugin: {
    readonly id: string;
    readonly version: string;
    readonly settings: Readonly<Record<string, unknown>>;
  };
  readonly invocation: PluginInvocationContext;
  readonly settings: {
    /** Reads a key declared in `contributes.settings`, with its default applied. */
    readonly get: <T>(key: string) => T;
  };
  readonly log: {
    readonly info: (message: string) => void;
    readonly error: (message: string) => void;
  };
  /** Present only when the manifest declares `network`. */
  readonly fetch?: typeof fetch;
}

export type PluginResult =
  | { readonly kind: "markdown"; readonly markdown: string }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "none" };

export type PluginHandler = (context: PluginContext) => PluginResult | Promise<PluginResult>;

/** The only export a code plugin needs: handler ids match `contributes.commands[].handler`. */
export interface T3Plugin {
  readonly handlers?: Readonly<Record<string, PluginHandler>>;
}

/** The host injects `--t3-*` CSS variables and updates them in place; no frame reload on theme. */
export interface PanelContext {
  readonly panelId: string;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly branch: string | null;
  readonly theme: "light" | "dark";
  /** The panel's own plugin settings, with defaults applied. */
  readonly settings: Readonly<Record<string, unknown>>;
}

export interface PluginAssetUrls {
  /** Served by the environment's server, never from the app's own bundle. */
  readonly asset: (pluginId: string, path: string) => string;
}
