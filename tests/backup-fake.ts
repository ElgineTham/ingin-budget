import type { BackupMeta, BackupStore } from "../server/handler";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** In-memory BackupStore with call recording and fault hooks. */
export class FakeBackupStore implements BackupStore {
  metas: BackupMeta[] = []; // newest first
  datas = new Map<string, unknown>();
  adds: { meta: BackupMeta; data: unknown }[] = [];
  getIds: string[] = [];
  listCalls = 0;
  failAdd: "no" | "reject" | "hang" = "no";
  failList = false;
  failGet = false;

  /** Preload a snapshot (not recorded as an add call). */
  seed(meta: BackupMeta, data: unknown): void {
    this.metas.unshift(clone(meta));
    this.datas.set(meta.id, clone(data));
  }

  async add(meta: BackupMeta, data: unknown): Promise<void> {
    this.adds.push({ meta: clone(meta), data: clone(data) });
    if (this.failAdd === "reject") throw new Error("boom: redis down");
    if (this.failAdd === "hang") return new Promise<void>(() => {});
    this.metas = this.metas.filter((m) => m.id !== meta.id);
    this.metas.unshift(clone(meta));
    this.datas.set(meta.id, clone(data));
  }

  async list(): Promise<BackupMeta[]> {
    this.listCalls++;
    if (this.failList) throw new Error("list down");
    return clone(this.metas);
  }

  async get(id: string): Promise<unknown | null> {
    this.getIds.push(id);
    if (this.failGet) throw new Error("get down");
    return this.datas.has(id) ? clone(this.datas.get(id)) : null;
  }
}
