export interface OfflineListingPayload {
  client_submission_id: string;
  ai_interaction_id: string | null;
  images: string[];
  title: string;
  description: string;
  craft_id: string;
  tags: string[];
  materials: number;
  hours: number;
  rate: number;
  ngo_cost: number;
  shipping: number;
}

export interface OfflineListingDraft {
  client_submission_id: string;
  payload: OfflineListingPayload;
  status: "QUEUED" | "SYNCING" | "SYNCED" | "FAILED" | "CONFLICT";
  message: string | null;
  saved_at: string;
}

export interface OfflineListingHistory {
  id: string;
  client_submission_id: string;
  status: "QUEUED" | "SYNCING" | "SYNCED" | "FAILED" | "CONFLICT";
  message: string | null;
  timestamp: string;
}

const DATABASE_NAME = "trifair-offline";
const STORE_NAME = "listing-drafts";
const HISTORY_STORE_NAME = "listing-history";

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Offline drafts are not supported by this browser."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "client_submission_id" });
      }
      if (!request.result.objectStoreNames.contains(HISTORY_STORE_NAME)) {
        request.result.createObjectStore(HISTORY_STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open offline draft storage."));
    request.onblocked = () => reject(new Error("Offline draft storage is blocked by another tab."));
  });
}

export async function getOfflineListingDrafts(): Promise<OfflineListingDraft[]> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).getAll();
      let drafts: OfflineListingDraft[] = [];
      request.onsuccess = () => {
        drafts = request.result as OfflineListingDraft[];
      };
      transaction.oncomplete = () => resolve(drafts);
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Could not read offline listing drafts."));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Offline listing draft read was interrupted."));
    });
  } finally {
    database.close();
  }
}

export async function saveOfflineListingDraft(draft: OfflineListingDraft): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(draft);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Could not save the offline listing draft."));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Offline listing draft save was interrupted."));
    });
  } finally {
    database.close();
  }
}

export async function deleteOfflineListingDraft(clientSubmissionId: string): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).delete(clientSubmissionId);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Could not remove the synced offline draft."));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Offline listing draft removal was interrupted."));
    });
  } finally {
    database.close();
  }
}

export async function recordOfflineListingHistory(history: OfflineListingHistory): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(HISTORY_STORE_NAME, "readwrite");
      transaction.objectStore(HISTORY_STORE_NAME).put(history);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Could not record offline listing history."));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Offline listing history update was interrupted."));
    });
  } finally {
    database.close();
  }
}

export async function getOfflineListingHistory(): Promise<OfflineListingHistory[]> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(HISTORY_STORE_NAME, "readonly");
      const request = transaction.objectStore(HISTORY_STORE_NAME).getAll();
      let history: OfflineListingHistory[] = [];
      request.onsuccess = () => {
        history = request.result as OfflineListingHistory[];
      };
      transaction.oncomplete = () =>
        resolve(history.sort((a, b) => b.timestamp.localeCompare(a.timestamp)));
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Could not read offline listing history."));
    });
  } finally {
    database.close();
  }
}
