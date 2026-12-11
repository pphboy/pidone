import { test, expect } from "@playwright/test";

const fixtureApi = "/api/projects/P-000000000001";

/** Keep chat-only task fixtures out of later board and evolution scenarios. */
export function trackChatFixtureTasks() {
  const ids = new Set<string>();
  test.afterEach(async ({ request }) => {
    for (const id of ids) {
      expect((await request.post(`${fixtureApi}/tasks/${id}/delete`, { data: {} })).ok()).toBeTruthy();
      expect((await request.post(`${fixtureApi}/tasks/${id}/purge`, { data: { confirmed: true } })).ok()).toBeTruthy();
    }
    ids.clear();
  });
  return (id: string | null | undefined) => { if (id) ids.add(id); };
}
