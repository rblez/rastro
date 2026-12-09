import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { init, type Rastro } from './core';
import type { RastroConfig } from './types';

const Ctx = createContext<Rastro | undefined>(undefined);

/**
 * Wrap your app once and every interactive element is tracked.
 *
 *   <RastroProvider endpoint="https://api.example.com/events" appId="my-app">
 *     <App />
 *   </RastroProvider>
 */
export function RastroProvider({ children, ...config }: RastroConfig & { children?: ReactNode }) {
  const ref = useRef<Rastro | undefined>(undefined);
  if (!ref.current && typeof window !== 'undefined') ref.current = init(config);
  return <Ctx.Provider value={ref.current}>{children}</Ctx.Provider>;
}

/** Access track / identify / register from any component. */
export function useRastro() {
  const r = useContext(Ctx);
  return {
    track: (name: string, props?: Record<string, unknown>) => r?.track(name, props),
    identify: (id: string, traits?: Record<string, unknown>) => r?.identify(id, traits),
    register: (props: Record<string, unknown>) => r?.register(props),
    instance: r,
  };
}

/** Fires an event when the component mounts (e.g. "checkout_viewed"). */
export function useTrackMount(name: string, props?: Record<string, unknown>) {
  const { track } = useRastro();
  useEffect(() => {
    track(name, props);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);
}

export type { RastroConfig };
