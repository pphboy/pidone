// A single navigation owner allows notifications and the message center to share
// validation and focus behavior. Superseded requests reject with AbortError.
export type OpenMessageSource = (sessionId: string, messageId: string) => Promise<boolean>;
let open: OpenMessageSource | undefined;
export function registerMessageNavigation(handler: OpenMessageSource) {
  open = handler;
  return () => { if (open === handler) open = undefined; };
}
export function openSource(sessionId: string, messageId: string): Promise<boolean> {
  return open ? open(sessionId, messageId) : Promise.resolve(false);
}
