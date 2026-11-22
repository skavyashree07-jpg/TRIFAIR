import { useEffect, useState } from "react";

const WISHLIST_KEY = "trifair.wishlist.v1";
const RECENT_KEY = "trifair.recent-products.v1";
const CHANGE_EVENT = "trifair:saved-products-change";

function readIds(key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(parsed) || !parsed.every((id) => typeof id === "string")) return [];
    return parsed;
  } catch (error) {
    console.error(`Could not read ${key} from local storage:`, error);
    return [];
  }
}

function saveIds(key: string, ids: string[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(ids));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch (error) {
    console.error(`Could not save ${key} to local storage:`, error);
  }
}

export function toggleSavedProduct(id: string) {
  const ids = readIds(WISHLIST_KEY);
  saveIds(WISHLIST_KEY, ids.includes(id) ? ids.filter((savedId) => savedId !== id) : [...ids, id]);
}

export function recordProductView(id: string) {
  const ids = readIds(RECENT_KEY);
  saveIds(RECENT_KEY, [id, ...ids.filter((savedId) => savedId !== id)].slice(0, 8));
}

function useIds(key: string) {
  const [ids, setIds] = useState<string[]>(() => readIds(key));
  useEffect(() => {
    const sync = () => setIds(readIds(key));
    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [key]);
  return ids;
}

export function useWishlistIds() {
  return useIds(WISHLIST_KEY);
}

export function useRecentlyViewedIds() {
  return useIds(RECENT_KEY);
}
