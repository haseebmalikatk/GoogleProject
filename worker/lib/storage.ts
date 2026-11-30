export interface StoredObject {
  body: Uint8Array;
  contentType: string;
  customMetadata: Record<string, string>;
}

export interface StorageAdapter {
  put(
    key: string,
    body: Uint8Array,
    contentType: string,
    customMetadata?: Record<string, string>,
  ): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
}

export class R2StorageAdapter implements StorageAdapter {
  constructor(private readonly bucket: R2Bucket) {}

  public async put(
    key: string,
    body: Uint8Array,
    contentType: string,
    customMetadata: Record<string, string> = {},
  ): Promise<void> {
    await this.bucket.put(key, body, {
      httpMetadata: { contentType },
      customMetadata,
    });
  }

  public async get(key: string): Promise<StoredObject | null> {
    const obj = await this.bucket.get(key);
    if (!obj) return null;
    const buffer = await obj.arrayBuffer();
    return {
      body: new Uint8Array(buffer),
      contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream',
      customMetadata: obj.customMetadata ?? {},
    };
  }
}

interface LocalEntry {
  object: StoredObject;
  expiresAt: number;
}

const TTL_24H_MS = 24 * 60 * 60 * 1000;

export class MemoryStorageAdapter implements StorageAdapter {
  private readonly items = new Map<string, LocalEntry>();

  public async put(
    key: string,
    body: Uint8Array,
    contentType: string,
    customMetadata: Record<string, string> = {},
  ): Promise<void> {
    this.evictExpired();
    this.items.set(key, {
      object: {
        body: new Uint8Array(body),
        contentType,
        customMetadata: { ...customMetadata },
      },
      expiresAt: Date.now() + TTL_24H_MS,
    });
  }

  public async get(key: string): Promise<StoredObject | null> {
    this.evictExpired();
    const entry = this.items.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.items.delete(key);
      return null;
    }
    return entry.object;
  }

  private evictExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.items.entries()) {
      if (v.expiresAt <= now) {
        this.items.delete(k);
      }
    }
  }
}
