// Type declarations for the preload bridge
export interface OrbytApi {
  send: (channel: string, ...args: any[]) => void;
  invoke: (channel: string, ...args: any[]) => Promise<any>;
  on: (channel: string, callback: (...args: any[]) => void) => () => void;
}

declare global {
  interface Window {
    orbyt: OrbytApi;
  }
}

export function useIpc() {
  return window.orbyt;
}
