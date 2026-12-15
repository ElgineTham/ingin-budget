import { handleRequest } from "../server/handler.js";
import type { LedgerStore } from "../server/handler.js";
import { backupsFromEnv } from "../server/backup-env.js";

// GET /api/backups never touches the main ledger store.
const unused = async (): Promise<never> => {
  throw new Error("Not used by /api/backups");
};
const store: LedgerStore = { get: unused, compareAndSet: unused };

export default {
  fetch(request: Request): Promise<Response> {
    return handleRequest(request, {
      store,
      passcode: process.env.APP_PASSCODE,
      backups: backupsFromEnv(process.env),
    });
  },
};
