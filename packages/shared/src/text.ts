// Plain text helpers with no zod, so the browser can import them without the schema library.

/** Characters as Postgres counts them (code points), not UTF-16 units. */
export const chatLength = (text: string): number => [...text].length;
