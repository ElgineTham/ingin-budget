import type { LedgerErrorCode } from "../ledger";
import type { AmountErrorCode } from "./money";

export type MessageCode =
  | LedgerErrorCode
  | AmountErrorCode
  | "INVALID_JSON"
  | "MISSING_MEMBERS"
  | "SAVE_FAILED"
  | "UNAUTHORIZED"
  | "NETWORK"
  | "NETWORK_ACTION"
  | "SERVER_ERROR"
  | "OFFLINE"
  | "UNKNOWN_BACKUP"
  | "BACKUP_UNAVAILABLE"
  | "BACKUP_NOT_CONFIGURED";

const MESSAGES: Record<MessageCode, string> = {
  INVALID_NAME: "Name must be 1-50 characters.",
  DUPLICATE_NAME: "That name already exists.",
  UNKNOWN_PERSON: "Unknown person.",
  SAME_PERSON: "Choose two different people.",
  INVALID_DESCRIPTION: "Description must be 1-200 characters.",
  INVALID_AMOUNT: "Amount must be between $0.01 and $1,000,000.00.",
  INVALID_DATE: "Enter a valid date.",
  INVALID_URL: "Receipt link must start with http:// or https://.",
  INVALID_SPLIT: "Split doesn't add up. Check the people and amounts.",
  INVALID_NOTE: "Note must be at most 200 characters.",
  OVERPAYMENT: "That would make payments exceed what's owed.",
  UNKNOWN_EXPENSE: "That expense no longer exists.",
  UNKNOWN_SETTLEMENT: "That payment no longer exists.",
  INVALID_DATA: "That backup isn't valid.",
  INVALID_JSON: "That backup isn't valid.",
  MISSING_MEMBERS: "Backup must include Elgine and Celine.",
  SAVE_FAILED: "Couldn't save on this device.",
  UNAUTHORIZED: "Wrong passcode.",
  NETWORK: "Can't reach the server. Check your connection.",
  NETWORK_ACTION: "Can't reach the server. It may not have saved, so check History before trying again.",
  SERVER_ERROR: "Something went wrong on the server. Try again.",
  OFFLINE: "Offline. Showing last synced data.",
  UNKNOWN_BACKUP: "That backup no longer exists.",
  BACKUP_UNAVAILABLE: "Can't reach the backup database. Try again.",
  BACKUP_NOT_CONFIGURED: "Backups aren't set up on the server yet.",
  EMPTY: "Enter an amount.",
  INVALID_FORMAT: "Enter an amount like 12.50.",
  TOO_MANY_DECIMALS: "Use at most 2 decimal places.",
  ZERO: "Amount must be more than $0.00.",
  TOO_LARGE: "Amount must be at most $1,000,000.00.",
};

export function messageFor(code: MessageCode): string {
  return MESSAGES[code];
}
