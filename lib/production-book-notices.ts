import { z } from "zod";

export const bookNoticeKind = z.enum(["event","announcement","sheet"]);
export const bookNoticeKeyPrefix = "production-book-notice:";
const noticeKey = z.tuple([bookNoticeKind,z.string().uuid(),z.coerce.number().int().positive(),z.string().uuid()]);

export function parseBookNoticeKey(key:string) {
  return noticeKey.safeParse(key.slice(bookNoticeKeyPrefix.length).split(":"));
}
