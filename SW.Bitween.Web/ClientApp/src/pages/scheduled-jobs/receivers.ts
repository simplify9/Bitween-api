/**
 * What a job's receiver reads, as far as its routes care: whether its items have a name a route can
 * match, and what that name is. Native receivers are known by id; a database is a receiver bound to a
 * data source. Anything else is read as files, which is what the legacy receivers were.
 */
export type ItemName = "file" | "subject" | null;

const LABELS: Record<string, string> = {
  NativeSftpReceiver: "SFTP folder",
  NativeFtpReceiver: "FTP folder",
  NativeRebexFtpReceiver: "FTP folder",
  NativeS3Receiver: "Amazon S3 bucket",
  NativeAzureBlobReceiver: "Azure Blob container",
  NativeImapReceiver: "IMAP mailbox",
  NativePop3Receiver: "POP3 mailbox",
  NativeRebexPop3Receiver: "POP3 mailbox",
  NativeHttpReceiver: "HTTP API",
};

export const itemNameOf = (receiverId: string | null, dataSourceId: number | null): ItemName => {
  if (dataSourceId !== null || receiverId === null) return null;
  if (/Imap|Pop3/i.test(receiverId)) return "subject";
  if (/Http/i.test(receiverId)) return null;
  return "file";
};

export const receiverLabel = (receiverId: string | null, dataSourceId: number | null): string =>
  dataSourceId !== null ? "Database" : receiverId === null ? "No receiver yet" : (LABELS[receiverId] ?? receiverId);

/**
 * Whether it moves past what it reads, so nothing can be left behind for the next run: a mailbox
 * kept by a bookmark (IMAP), an HTTP API and a database. POP3 has no bookmark - an email left in the
 * mailbox is listed again next run, like a file left in a folder.
 */
export const readsForward = (receiverId: string | null, dataSourceId: number | null): boolean =>
  itemNameOf(receiverId, dataSourceId) !== "file" && !/Pop3/i.test(receiverId ?? "");

/** An item and its kind in words: "file", "email", or "item". */
export const itemNoun = (name: ItemName) => (name === "file" ? "file" : name === "subject" ? "email" : "item");
