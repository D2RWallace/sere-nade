export type SavedAudioFile = { id: string; name: string; relativePath: string; blob: Blob };

export type SavedTrackMetadata = {
  id: string;
  fileName: string;
  relativePath: string;
  title: string;
  artist: string;
  album?: string;
  trackNumber?: number;
  discNumber?: number;
  time: string;
  artworkKey?: string;
  artworkUrl?: string;
  tagsRead?: boolean;
};

export type SavedArtworkRecord = {
  id: string;
  blob: Blob;
};

const AUDIO_LIBRARY_DB = "untitled-audio-library";
const AUDIO_LIBRARY_DB_VERSION = 3;
const AUDIO_LIBRARY_STORE = "audioFiles";
const TRACK_METADATA_STORE = "trackMetadata";
const ARTWORK_STORE = "artwork";
const STREAMING_TRACKS_STORE = "streamingTracks";

const COVERFLOW_BACKGROUND_DB = "listening-room-settings";
const COVERFLOW_BACKGROUND_STORE = "visuals";

function openAudioLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(AUDIO_LIBRARY_DB, AUDIO_LIBRARY_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(AUDIO_LIBRARY_STORE)) {
        db.createObjectStore(AUDIO_LIBRARY_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(TRACK_METADATA_STORE)) {
        db.createObjectStore(TRACK_METADATA_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(ARTWORK_STORE)) {
        db.createObjectStore(ARTWORK_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STREAMING_TRACKS_STORE)) {
        db.createObjectStore(STREAMING_TRACKS_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function initAudioLibraryMetadata(initialMetadata?: SavedTrackMetadata[]): Promise<void> {
  const db = await openAudioLibraryDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([TRACK_METADATA_STORE, ARTWORK_STORE], "readwrite");
      const metadataStore = tx.objectStore(TRACK_METADATA_STORE);
      const artworkStore = tx.objectStore(ARTWORK_STORE);
      metadataStore.clear();
      artworkStore.clear();
      initialMetadata?.forEach((meta) => {
        metadataStore.put(meta);
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function cacheAudioLibraryFiles(files: File[]): Promise<void> {
  const db = await openAudioLibraryDb();
  try {
    try {
      await new Promise<void>((resolve, reject) => {
        const clearTx = db.transaction([AUDIO_LIBRARY_STORE], "readwrite");
        clearTx.objectStore(AUDIO_LIBRARY_STORE).clear();
        clearTx.oncomplete = () => resolve();
        clearTx.onerror = () => reject(clearTx.error);
      });

      const chunkSize = 25;
      for (let i = 0; i < files.length; i += chunkSize) {
        const chunk = files.slice(i, i + chunkSize);
        await new Promise<void>((resolve, reject) => {
          const chunkTx = db.transaction([AUDIO_LIBRARY_STORE], "readwrite");
          const audioStore = chunkTx.objectStore(AUDIO_LIBRARY_STORE);
          chunk.forEach((file) => {
            const relativePath = file.webkitRelativePath || file.name;
            audioStore.put({ id: relativePath, name: file.name, relativePath, blob: file } as SavedAudioFile);
          });
          chunkTx.oncomplete = () => resolve();
          chunkTx.onerror = () => reject(chunkTx.error);
          chunkTx.onabort = () => reject(chunkTx.error);
        });
      }
    } catch (blobErr) {
      console.warn("Audio blob cache hit browser quota partway through; metadata and artwork preserved:", blobErr);
    }
  } finally {
    db.close();
  }
}

export async function saveTrackMetadataBatch(
  entries: SavedTrackMetadata[],
  artworkBlobs?: Array<{ id: string; blob: Blob }>,
): Promise<void> {
  if (entries.length === 0 && (!artworkBlobs || artworkBlobs.length === 0)) return;
  const db = await openAudioLibraryDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([TRACK_METADATA_STORE, ARTWORK_STORE], "readwrite");
      const metadataStore = transaction.objectStore(TRACK_METADATA_STORE);
      const artworkStore = transaction.objectStore(ARTWORK_STORE);
      entries.forEach((entry) => metadataStore.put(entry));
      artworkBlobs?.forEach((art) => artworkStore.put(art));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function loadCachedLibraryMetadata(): Promise<{
  metadata: SavedTrackMetadata[];
  artworkUrls: Map<string, string>;
}> {
  const db = await openAudioLibraryDb();
  try {
    const [metadata, artworkRecords] = await Promise.all([
      new Promise<SavedTrackMetadata[]>((resolve, reject) => {
        const request = db.transaction(TRACK_METADATA_STORE, "readonly").objectStore(TRACK_METADATA_STORE).getAll();
        request.onsuccess = () => resolve((request.result || []) as SavedTrackMetadata[]);
        request.onerror = () => reject(request.error);
      }),
      new Promise<SavedArtworkRecord[]>((resolve, reject) => {
        const request = db.transaction(ARTWORK_STORE, "readonly").objectStore(ARTWORK_STORE).getAll();
        request.onsuccess = () => resolve((request.result || []) as SavedArtworkRecord[]);
        request.onerror = () => reject(request.error);
      }),
    ]);

    metadata.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true }));
    const artworkUrls = new Map<string, string>();
    for (const record of artworkRecords) {
      artworkUrls.set(record.id, URL.createObjectURL(record.blob));
    }
    return { metadata, artworkUrls };
  } finally {
    db.close();
  }
}

function toSavedFile(record: SavedAudioFile): File {
  const file = new File([record.blob], record.name, { type: record.blob.type, lastModified: Date.now() });
  try {
    Object.defineProperty(file, "webkitRelativePath", { value: record.relativePath });
  } catch {
    /* ignore if non-configurable */
  }
  return file;
}

/** Streams cached audio files from IndexedDB in small batches so multi-GB libraries never OOM `getAll()`. */
export async function forEachAudioLibraryFile(
  onBatch: (files: File[]) => Promise<void> | void,
  options?: { batchSize?: number; onlyIds?: Set<string> },
): Promise<{ totalStored: number; processed: number }> {
  const batchSize = Math.max(1, options?.batchSize ?? 16);
  const onlyIds = options?.onlyIds;
  const db = await openAudioLibraryDb();
  try {
    const allKeys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const req = db.transaction(AUDIO_LIBRARY_STORE, "readonly").objectStore(AUDIO_LIBRARY_STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    const targetKeys = (
      onlyIds ? allKeys.filter((key) => typeof key === "string" && onlyIds.has(key)) : allKeys
    ).sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));

    let processed = 0;
    for (let i = 0; i < targetKeys.length; i += batchSize) {
      const slice = targetKeys.slice(i, i + batchSize);
      const records = await new Promise<SavedAudioFile[]>((resolve, reject) => {
        const tx = db.transaction(AUDIO_LIBRARY_STORE, "readonly");
        const store = tx.objectStore(AUDIO_LIBRARY_STORE);
        const found: SavedAudioFile[] = [];
        slice.forEach((key) => {
          const req = store.get(key);
          req.onsuccess = () => {
            if (req.result) found.push(req.result as SavedAudioFile);
          };
        });
        tx.oncomplete = () => resolve(found);
        tx.onerror = () => reject(tx.error);
      });
      if (records.length > 0) {
        await onBatch(records.map(toSavedFile));
        processed += records.length;
      }
    }
    return { totalStored: allKeys.length, processed };
  } finally {
    db.close();
  }
}

export async function loadAudioFileBlobUrl(id: string): Promise<string | null> {
  const db = await openAudioLibraryDb();
  try {
    const record = await new Promise<SavedAudioFile | undefined>((resolve, reject) => {
      const request = db.transaction(AUDIO_LIBRARY_STORE, "readonly").objectStore(AUDIO_LIBRARY_STORE).get(id);
      request.onsuccess = () => resolve(request.result as SavedAudioFile | undefined);
      request.onerror = () => reject(request.error);
    });
    return record ? URL.createObjectURL(record.blob) : null;
  } finally {
    db.close();
  }
}

function openVisualSettingsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(COVERFLOW_BACKGROUND_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(COVERFLOW_BACKGROUND_STORE)) {
        db.createObjectStore(COVERFLOW_BACKGROUND_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveCoverflowBackground(value: Blob | null): Promise<void> {
  const db = await openVisualSettingsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(COVERFLOW_BACKGROUND_STORE, "readwrite");
      const store = transaction.objectStore(COVERFLOW_BACKGROUND_STORE);
      if (value) store.put(value, "coverflow-background");
      else store.delete("coverflow-background");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

// Older versions saved a data-URL string; newer ones save the image file itself.
export async function loadCoverflowBackground(): Promise<Blob | string | null> {
  const db = await openVisualSettingsDb();
  try {
    return await new Promise<Blob | string | null>((resolve, reject) => {
      const request = db
        .transaction(COVERFLOW_BACKGROUND_STORE, "readonly")
        .objectStore(COVERFLOW_BACKGROUND_STORE)
        .get("coverflow-background");
      request.onsuccess = () => {
        const result = request.result;
        resolve(result instanceof Blob || typeof result === "string" ? result : null);
      };
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function saveStreamingTracksToDb(tracks: unknown[]): Promise<void> {
  const db = await openAudioLibraryDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STREAMING_TRACKS_STORE, "readwrite");
      tx.objectStore(STREAMING_TRACKS_STORE).put(tracks, "catalog");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadStreamingTracksFromDb(): Promise<unknown[] | null> {
  const db = await openAudioLibraryDb();
  try {
    return await new Promise<unknown[] | null>((resolve, reject) => {
      const request = db
        .transaction(STREAMING_TRACKS_STORE, "readonly")
        .objectStore(STREAMING_TRACKS_STORE)
        .get("catalog");
      request.onsuccess = () => {
        resolve(Array.isArray(request.result) ? request.result : null);
      };
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
