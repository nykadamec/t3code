/**
 * The only supported way for plugin code to reach T3 Code. The host freezes this object onto the
 * frame before any plugin script runs; the postMessage protocol underneath is internal and may
 * change without a manifest version bump.
 */
export interface T3HostApi {
  readonly api: { readonly major: number; readonly minor: number };
  readonly host: {
    readonly call: <T>(
      method: string,
      params?: unknown,
      options?: { readonly signal?: AbortSignal },
    ) => Promise<T>;
    /** Synchronous, so a plugin can guard newer methods before calling them. */
    readonly has: (method: string) => boolean;
  };
  readonly on: (
    event: string,
    handler: (payload: unknown) => void,
  ) => { readonly dispose: () => void };
  readonly settings: {
    readonly get: <T>(key: string) => T;
    readonly set: (key: string, value: unknown) => Promise<void>;
  };
  readonly log: (message: string) => void;
  readonly shell: {
    /** Desktop only, and only from a click or key press inside the frame. */
    readonly openExternal: (url: string) => Promise<{ readonly opened: boolean }>;
  };
}

declare global {
  interface Window {
    /** Absent in a build that loads plugin frames without a host bridge. */
    readonly t3?: T3HostApi;
  }
}

export function t3Bridge(): T3HostApi {
  if (window.t3 === undefined) throw new Error("T3 Code did not install a plugin bridge.");
  return window.t3;
}
