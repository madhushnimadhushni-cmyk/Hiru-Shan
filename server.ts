import express, { type Request, type Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { buildStoredZip, type ZipEntryInput } from "./src/utils/zipArchive.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";
const ROOM_TTL_MS = 10 * 60 * 1000;

interface RelayStatus {
  mode: "screen" | "camera";
  facing: "environment" | "user";
  hostPeerId?: string | null;
  error?: string;
}

interface RelayRoom {
  hostClients: Set<Response>;
  viewerClients: Set<Response>;
  status: RelayStatus | null;
  latestFrameDataUrl: string | null;
  lastActivityAt: number;
  offlineTimer: ReturnType<typeof setTimeout> | null;
}

const VALID_COMMANDS = new Set([
  "SWITCH_TO_CAMERA",
  "FLIP_CAMERA",
  "SWITCH_TO_SCREEN",
  "REMOTE_STOP",
]);

function sanitizeRoom(raw: string): string {
  return raw.trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
}

const rooms = new Map<string, RelayRoom>();

function getOrCreateRoom(roomId: string): RelayRoom {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      hostClients: new Set(),
      viewerClients: new Set(),
      status: null,
      latestFrameDataUrl: null,
      lastActivityAt: Date.now(),
      offlineTimer: null,
    };
    rooms.set(roomId, room);
  }
  room.lastActivityAt = Date.now();
  return room;
}

function sendSseEvent(res: Response, eventName: string, data: string): void {
  if (res.writableEnded) return;
  try {
    res.write(`event: ${eventName}\ndata: ${data}\n\n`);
  } catch {
    // Ignore closed stream writes.
  }
}

function broadcastViewerPresence(room: RelayRoom): void {
  const payload = JSON.stringify({ viewerCount: room.viewerClients.size });
  for (const hostRes of room.hostClients) {
    sendSseEvent(hostRes, "presence", payload);
  }
}

function initSseHeaders(res: Response): void {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms.entries()) {
    if (
      room.hostClients.size === 0 &&
      room.viewerClients.size === 0 &&
      now - room.lastActivityAt > ROOM_TTL_MS
    ) {
      rooms.delete(id);
    }
  }
}, 60_000).unref();

async function startServer() {
  const app = express();

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/download/readme", (_req, res) => {
    const readmePath = path.resolve(__dirname, "README.md");
    if (!fs.existsSync(readmePath)) {
      res.status(404).json({ error: "README.md not found" });
      return;
    }
    const content = fs.readFileSync(readmePath);
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="README.md"');
    res.setHeader("Cache-Control", "no-store");
    res.send(content);
  });

  app.get("/api/download/flutter-zip", (_req, res) => {
    const flutterDir = path.resolve(__dirname, "background_cam_app");
    if (!fs.existsSync(flutterDir)) {
      res.status(404).json({ error: "background_cam_app not found" });
      return;
    }

    const entries: ZipEntryInput[] = [];
    const readmePath = path.resolve(__dirname, "README.md");
    if (fs.existsSync(readmePath)) {
      entries.push({
        name: "README.md",
        data: new Uint8Array(fs.readFileSync(readmePath)),
      });
    }

    const ignoredDirs = new Set(["build", ".dart_tool", ".gradle", ".idea"]);
    const walkDir = (dir: string, prefix: string) => {
      const dirents = fs.readdirSync(dir, { withFileTypes: true });
      dirents.sort((a, b) => a.name.localeCompare(b.name));
      for (const dirent of dirents) {
        if (dirent.isDirectory()) {
          if (ignoredDirs.has(dirent.name)) continue;
          walkDir(path.join(dir, dirent.name), `${prefix}/${dirent.name}`);
        } else if (dirent.isFile()) {
          entries.push({
            name: `${prefix}/${dirent.name}`,
            data: new Uint8Array(fs.readFileSync(path.join(dir, dirent.name))),
          });
        }
      }
    };

    walkDir(flutterDir, "background_cam_app");
    const zipBytes = buildStoredZip(entries);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="background_cam_app.zip"'
    );
    res.setHeader("Cache-Control", "no-store");
    res.send(Buffer.from(zipBytes));
  });

  app.get("/api/docs-bundle", (_req, res) => {
    const readmePath = path.resolve(__dirname, "README.md");
    const readme = fs.existsSync(readmePath)
      ? fs.readFileSync(readmePath, "utf-8")
      : "";

    const flutterDir = path.resolve(__dirname, "background_cam_app");
    const files: Array<{ path: string; content: string }> = [];
    const ignoredDirs = new Set(["build", ".dart_tool", ".gradle", ".idea"]);
    const allowedExts = new Set([".yaml", ".xml", ".dart", ".gradle", ".properties", ".kt"]);

    if (fs.existsSync(flutterDir)) {
      const walkText = (dir: string, prefix: string) => {
        const dirents = fs.readdirSync(dir, { withFileTypes: true });
        dirents.sort((a, b) => a.name.localeCompare(b.name));
        for (const dirent of dirents) {
          if (dirent.isDirectory()) {
            if (ignoredDirs.has(dirent.name)) continue;
            walkText(path.join(dir, dirent.name), `${prefix}/${dirent.name}`);
          } else if (dirent.isFile()) {
            const ext = path.extname(dirent.name).toLowerCase();
            if (!allowedExts.has(ext)) continue;
            files.push({
              path: `${prefix}/${dirent.name}`,
              content: fs.readFileSync(path.join(dir, dirent.name), "utf-8"),
            });
          }
        }
      };
      walkText(flutterDir, "background_cam_app");
    }

    res.setHeader("Cache-Control", "no-store");
    res.json({ readme, files });
  });

  app.get("/api/relay/:roomId/host-events", (req: Request, res: Response) => {
    const roomId = sanitizeRoom(String(req.params.roomId ?? ""));
    if (!roomId) {
      res.status(400).json({ error: "Invalid roomId" });
      return;
    }

    initSseHeaders(res);
    const room = getOrCreateRoom(roomId);
    if (room.offlineTimer) {
      clearTimeout(room.offlineTimer);
      room.offlineTimer = null;
    }
    room.hostClients.add(res);
    sendSseEvent(
      res,
      "presence",
      JSON.stringify({ viewerCount: room.viewerClients.size })
    );

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, 20_000);

    req.on("close", () => {
      clearInterval(keepAlive);
      room.hostClients.delete(res);
      if (room.hostClients.size === 0 && !room.offlineTimer) {
        room.offlineTimer = setTimeout(() => {
          room.offlineTimer = null;
          if (room.hostClients.size === 0) {
            room.status = null;
            room.latestFrameDataUrl = null;
            for (const viewerRes of room.viewerClients) {
              sendSseEvent(viewerRes, "host-offline", "{}");
            }
          }
        }, 4000);
      }
    });
  });

  app.get("/api/relay/:roomId/viewer-events", (req: Request, res: Response) => {
    const roomId = sanitizeRoom(String(req.params.roomId ?? ""));
    if (!roomId) {
      res.status(400).json({ error: "Invalid roomId" });
      return;
    }

    initSseHeaders(res);
    const room = getOrCreateRoom(roomId);
    room.viewerClients.add(res);

    if (room.status) {
      sendSseEvent(res, "status", JSON.stringify(room.status));
    }
    if (room.latestFrameDataUrl) {
      sendSseEvent(res, "frame", room.latestFrameDataUrl);
    }
    broadcastViewerPresence(room);

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, 20_000);

    req.on("close", () => {
      clearInterval(keepAlive);
      room.viewerClients.delete(res);
      broadcastViewerPresence(room);
    });
  });

  app.post(
    "/api/relay/:roomId/frame",
    express.raw({ type: ["image/jpeg", "image/webp", "application/octet-stream"], limit: "1mb" }),
    (req: Request, res: Response) => {
      const roomId = sanitizeRoom(String(req.params.roomId ?? ""));
      if (!roomId) {
        res.status(400).json({ error: "Invalid roomId" });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: "Empty frame" });
        return;
      }

      const contentType = String(req.headers["content-type"] || "image/jpeg").split(";")[0];
      const mimeType = contentType === "image/webp" ? "image/webp" : "image/jpeg";
      const dataUrl = `data:${mimeType};base64,${req.body.toString("base64")}`;

      const room = getOrCreateRoom(roomId);
      room.latestFrameDataUrl = dataUrl;
      for (const viewerRes of room.viewerClients) {
        sendSseEvent(viewerRes, "frame", dataUrl);
      }

      res.status(204).end();
    }
  );

  app.post(
    "/api/relay/:roomId/audio",
    express.raw({ type: "application/octet-stream", limit: "256kb" }),
    (req: Request, res: Response) => {
      const roomId = sanitizeRoom(String(req.params.roomId ?? ""));
      if (!roomId) {
        res.status(400).json({ error: "Invalid roomId" });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: "Empty audio" });
        return;
      }

      const rawRate = Number(req.headers["x-sample-rate"]);
      const sampleRate =
        Number.isFinite(rawRate) && rawRate >= 8000 && rawRate <= 96000
          ? Math.round(rawRate)
          : 16000;

      const room = getOrCreateRoom(roomId);
      if (room.viewerClients.size > 0) {
        const payload = JSON.stringify({
          sampleRate,
          pcmBase64: req.body.toString("base64"),
        });
        for (const viewerRes of room.viewerClients) {
          sendSseEvent(viewerRes, "audio", payload);
        }
      }

      res.status(204).end();
    }
  );

  app.post(
    "/api/relay/:roomId/status",
    express.json({ limit: "16kb" }),
    (req: Request, res: Response) => {
      const roomId = sanitizeRoom(String(req.params.roomId ?? ""));
      if (!roomId) {
        res.status(400).json({ error: "Invalid roomId" });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      if (
        !body ||
        (body.mode !== "screen" && body.mode !== "camera") ||
        (body.facing !== "environment" && body.facing !== "user")
      ) {
        res.status(400).json({ error: "Invalid status payload" });
        return;
      }

      const hostPeerId =
        typeof body.hostPeerId === "string"
          ? sanitizeRoom(body.hostPeerId) || null
          : body.hostPeerId === null
          ? null
          : undefined;

      const status: RelayStatus = {
        mode: body.mode,
        facing: body.facing,
        ...(hostPeerId !== undefined ? { hostPeerId } : {}),
        ...(typeof body.error === "string" ? { error: body.error } : {}),
      };

      const room = getOrCreateRoom(roomId);
      room.status = status;
      const serialized = JSON.stringify(status);
      for (const viewerRes of room.viewerClients) {
        sendSseEvent(viewerRes, "status", serialized);
      }

      res.json({ ok: true });
    }
  );

  app.post(
    "/api/relay/:roomId/command",
    express.json({ limit: "8kb" }),
    (req: Request, res: Response) => {
      const roomId = sanitizeRoom(String(req.params.roomId ?? ""));
      if (!roomId) {
        res.status(400).json({ error: "Invalid roomId" });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      const command = body?.command;
      if (typeof command !== "string" || !VALID_COMMANDS.has(command)) {
        res.status(400).json({ error: "Invalid command" });
        return;
      }

      const room = getOrCreateRoom(roomId);
      const payload = JSON.stringify({ command });
      for (const hostRes of room.hostClients) {
        sendSseEvent(hostRes, "command", payload);
      }

      if (command === "REMOTE_STOP") {
        room.status = null;
        room.latestFrameDataUrl = null;
        for (const viewerRes of room.viewerClients) {
          sendSseEvent(viewerRes, "stopped", "{}");
        }
      }

      res.json({ ok: true });
    }
  );

  app.post("/api/relay/:roomId/stop", (req: Request, res: Response) => {
    const roomId = sanitizeRoom(String(req.params.roomId ?? ""));
    if (!roomId) {
      res.status(400).json({ error: "Invalid roomId" });
      return;
    }
    const room = rooms.get(roomId);
    if (room) {
      room.status = null;
      room.latestFrameDataUrl = null;
      for (const viewerRes of room.viewerClients) {
        sendSseEvent(viewerRes, "stopped", "{}");
      }
    }
    res.json({ ok: true });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Not built");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
