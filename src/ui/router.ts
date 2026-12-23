import { useSyncExternalStore } from "react";

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};
const current = () => window.location.hash.replace(/^#/, "") || "/";

export const usePath = () => useSyncExternalStore(subscribe, current);
export const navigate = (path: string) => {
  window.location.hash = path;
};
