
export function resolveBaseUrl(): string {
  if (typeof window === "undefined") return "";
  return window.location.origin + window.location.pathname;
}

export function generateRoomId(): string {
  return (
    "CG-" +
    Math.random().toString(36).substring(2, 8).toUpperCase()
  );
}

export function buildHostInviteUrl(
  baseUrl: string,
  roomId: string,
  videoUrl = ""
): string {
  const url = new URL(baseUrl);
  url.searchParams.set("mode", "host");
  url.searchParams.set("room", roomId);

  if (videoUrl.trim()) {
    url.searchParams.set("video", videoUrl.trim());
  }

  return url.toString();
}

export function buildViewerUrl(
  baseUrl: string,
  roomId: string,
  direct = false
): string {
  const url = new URL(baseUrl);
  url.searchParams.set("mode", "viewer");
  url.searchParams.set("room", roomId);
  url.searchParams.set("direct", String(direct));

  return url.toString();
}

export function parseAppRoute(search: string) {
  const params = new URLSearchParams(search);

  const mode = params.get("mode");
  const roomId = params.get("room") || "";

  if (mode === "host" && roomId) {
    return {
      mode: "host" as const,
      roomId,
      customVideoUrl: params.get("video") || undefined,
      direct: false,
    };
  }

  if (mode === "viewer" && roomId) {
    return {
      mode: "viewer" as const,
      roomId,
      direct: params.get("direct") === "true",
      customVideoUrl: undefined,
    };
  }

  return {
    mode: "setup" as const,
    roomId: "",
    direct: false,
    customVideoUrl: undefined,
  };
}
