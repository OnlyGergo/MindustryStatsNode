/** The visitor's IANA timezone; UTC on the server and in browsers that won't say. */
export const browserTimeZone = (): string => {
  if (typeof window === "undefined") return "UTC";
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
