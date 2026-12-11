import { QueryClient } from "@tanstack/react-query";

const pathname = typeof location === "undefined" ? "/" : location.pathname;
const matched = /^\/projects\/(P-[a-f0-9]{12})(\/preview)?\/?$/.exec(pathname);
/** Fixed for the lifetime of the document. Project changes are navigations. */
export const currentProjectId = matched?.[1] ?? null;
export const isProjectPreview = !!matched?.[2];
export const isProjectHome = pathname === "/";
export const projectStatusKey = ["project-status", currentProjectId] as const;
export const projectsKey = ["projects"] as const;
export const serviceClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true } } });

export function projectPage(id: string | null = currentProjectId) {
  if (!id) return "/";
  return "/projects/" + encodeURIComponent(id);
}
export function projectApiPath(path: string) {
  if (!currentProjectId || !path.startsWith("/api/"))
    throw new Error("A project API requires an explicit project document");
  return "/api/projects/" + currentProjectId + path.slice(4);
}
export function refreshProjectStatus() {
  if (currentProjectId) void serviceClient.invalidateQueries({ queryKey: projectStatusKey });
}
export function projectOpenLink(id: string) {
  return projectPage(id) + "?open=1";
}
