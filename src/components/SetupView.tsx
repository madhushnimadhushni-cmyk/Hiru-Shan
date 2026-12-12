import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Link2,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  Share2,
  X,
} from "lucide-react";
import { copyText, triggerExternalUri } from "../utils/clipboard";
import {
  buildHostInviteUrl,
  buildSmsInviteHref,
  buildViewerUrl,
  buildWhatsAppShareUrl,
  generateRoomId,
  isPrivateDevPreviewUrl,
  normalizeCustomBaseUrl,
  resolveBaseUrl,
} from "../utils/shareSession";
import { generateStandaloneHtml } from "../utils/standaloneHtml";

const CUSTOM_BASE_STORAGE_KEY = "screenSharePublicBaseUrl";

interface SetupViewProps {
  onToast: (message: string) => void;
}

export function SetupView({ onToast }: SetupViewProps) {
  const [roomId, setRoomId] = useState(() => generateRoomId());
  const [videoUrl, setVideoUrl] = useState("");
  const [copiedRecently, setCopiedRecently] = useState(false);
  const [preferCustomPanel, setPreferCustomPanel] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<"readme" | "zip" | null>(
    null
  );
  const [docsOpen, setDocsOpen] = useState(false);
  const [docsTab, setDocsTab] = useState<"readme" | "flutter">("readme");
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState("");
  const [docsBundle, setDocsBundle] = useState<{
    readme: string;
    files: Array<{ path: string; content: string }>;
  } | null>(null);

  const [customBaseInput, setCustomBaseInput] = useState(() => {
    try {
      return typeof window !== "undefined"
        ? window.localStorage.getItem(CUSTOM_BASE_STORAGE_KEY) ?? ""
        : "";
    } catch {
      return "";
    }
  });

  const baseUrl = useMemo(() => resolveBaseUrl(), []);
  const isPrivatePreview = useMemo(
    () => isPrivateDevPreviewUrl(baseUrl),
    [baseUrl]
  );
  const validCustomBase = useMemo(
    () => normalizeCustomBaseUrl(customBaseInput),
    [customBaseInput]
  );

  const effectiveBaseUrl = validCustomBase ?? baseUrl;

  const hostInviteUrl = useMemo(
    () => buildHostInviteUrl(effectiveBaseUrl, roomId, videoUrl),
    [effectiveBaseUrl, roomId, videoUrl]
  );

  const viewerUrl = useMemo(
    () => buildViewerUrl(baseUrl, roomId, Boolean(validCustomBase)),
    [baseUrl, roomId, validCustomBase]
  );

  const handleCustomBaseChange = (val: string) => {
    setCustomBaseInput(val);
    try {
      if (val.trim()) {
        window.localStorage.setItem(CUSTOM_BASE_STORAGE_KEY, val);
      } else {
        window.localStorage.removeItem(CUSTOM_BASE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage failures in private browsing.
    }
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const loadDocsBundle = async () => {
    if (docsBundle) return docsBundle;
    const res = await fetch("/api/docs-bundle", {
      credentials: "same-origin",
      cache: "no-store",
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (!res.ok || !contentType.includes("application/json")) {
      throw new Error("Load failed");
    }
    const data = (await res.json()) as {
      readme: string;
      files: Array<{ path: string; content: string }>;
    };
    setDocsBundle(data);
    return data;
  };

  const handleOpenDocsModal = async (
    initialTab: "readme" | "flutter" = "readme"
  ) => {
    setDocsTab(initialTab);
    setDocsOpen(true);
    if (docsBundle) return;

    setDocsLoading(true);
    setDocsError("");
    try {
      await loadDocsBundle();
    } catch {
      setDocsError("විස්තර ගොනු පූරණය කිරීමේ දෝෂයකි. නැවත උත්සාහ කරන්න.");
    } finally {
      setDocsLoading(false);
    }
  };

  const handleShareDocs = async () => {
    try {
      const bundle = await loadDocsBundle();
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function"
      ) {
        try {
          await navigator.share({
            title: "Screen & Camera Share / CamGuard Pro",
            text: bundle.readme,
          });
          return;
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") {
            return;
          }
        }
      }
      const copied = await copyText(bundle.readme);
      onToast(
        copied
          ? "App විස්තර Copy කළා — Google Chat හෝ Gemini හි Paste කරන්න!"
          : "Share කිරීම අසාර්ථකයි"
      );
    } catch {
      onToast("විස්තර පූරණය කිරීම අසාර්ථකයි");
    }
  };

  const handleSendToGemini = async () => {
    try {
      const bundle = await loadDocsBundle();
      const copied = await copyText(bundle.readme);
      onToast(
        copied
          ? "විස්තර Copy කළා! දැන් Gemini හි Paste කර Send කරන්න."
          : "Copy කිරීම අසාර්ථකයි — README බොත්තමෙන් Copy කරන්න"
      );
      const a = document.createElement("a");
      a.href = "https://gemini.google.com/app";
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      onToast("විස්තර පූරණය කිරීම අසාර්ථකයි");
    }
  };

  const handleDownloadServerFile = async (
    key: "readme" | "zip",
    endpoint: string,
    filename: string,
    successToast: string
  ) => {
    if (downloadingKey) return;
    setDownloadingKey(key);
    try {
      const res = await fetch(endpoint, {
        credentials: "same-origin",
        cache: "no-store",
      });
      const contentType = res.headers.get("content-type") ?? "";
      if (!res.ok || contentType.includes("text/html")) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      triggerBlobDownload(blob, filename);
      onToast(successToast);
    } catch {
      onToast(
        "Direct Download සඳහා මෙම Browser එකෙන් ඉඩ නොමැත — තිරය මත විස්තර විවෘත කරන ලදී"
      );
      void handleOpenDocsModal(key === "zip" ? "flutter" : "readme");
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadStandalone = () => {
    try {
      const html = generateStandaloneHtml();
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      triggerBlobDownload(blob, "index.html");
      onToast(
        "index.html Downloads වෙත save විය — එය Open නොකර Tiiny.host වෙත Upload කරන්න"
      );
    } catch {
      onToast("ගොනුව බාගත කිරීම අසාර්ථකයි");
    }
  };

  const handleCopyStandaloneHtml = async () => {
    const html = generateStandaloneHtml();
    const copied = await copyText(html);
    if (copied) {
      onToast("HTML කේතය Copy කළා!");
    } else {
      onToast("HTML Copy කිරීම අසාර්ථකයි");
    }
  };

  const handleCopyDocText = async (text: string, label: string) => {
    const copied = await copyText(text);
    onToast(copied ? `${label} Copy කළා!` : `${label} Copy කිරීම අසාර්ථකයි`);
  };

  const handleRegenerateRoom = () => {
    const nextRoomId = generateRoomId();
    setRoomId(nextRoomId);
    setCopiedRecently(false);
    onToast(`නව Room කේතය: ${nextRoomId}`);
  };

  const handleWhatsAppShare = () => {
    const anchor = document.createElement("a");
    anchor.href = buildWhatsAppShareUrl(hostInviteUrl);
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const handleMessengerShare = async () => {
    const message = `මෙම Link එක Open කරන්න: ${hostInviteUrl}`;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "Host Link",
          text: message,
          url: hostInviteUrl,
        });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }
        onToast("Share කිරීම අසාර්ථකයි");
        return;
      }
    }

    const copied = await copyText(message);
    if (copied) {
      onToast("Link එක Copy කළා. Messenger එකට Paste කරන්න.");
    } else {
      onToast("Link එක Copy කළ නොහැකි වුණා");
    }
  };

  const handleSmsShare = () => {
    triggerExternalUri(buildSmsInviteHref(hostInviteUrl));
  };

  const handleCopyLink = async () => {
    const copied = await copyText(hostInviteUrl);
    if (copied) {
      setCopiedRecently(true);
      onToast("Host Link එක Copy කළා");
      window.setTimeout(() => setCopiedRecently(false), 1800);
    } else {
      onToast("Link එක Copy කළ නොහැකි වුණා");
    }
  };

  return (
    <main
      id="mode-setup"
      className="flex min-h-dvh w-full items-center justify-center overflow-y-auto bg-[#0b0f19] px-4 py-8 sm:px-8 lg:py-12"
      style={{
        backgroundImage:
          "radial-gradient(circle at top, rgba(30, 58, 138, 0.36) 0%, #0b0f19 62%)",
      }}
    >
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 items-center gap-6 lg:grid-cols-12 lg:gap-14">
        <div className="text-center lg:col-span-5 lg:text-left">
          <h1 className="font-display text-[1.7rem] font-bold tracking-[-0.01em] text-slate-50 sm:text-4xl [text-wrap:balance]">
            Screen &amp; Camera Share
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-300 sm:text-base">
            Host Link එක යවා මෙම දුරකථනයෙන්ම සජීවීව නරඹන්න
          </p>

          <ol className="mt-8 hidden space-y-4 border-t border-white/10 pt-6 text-sm text-slate-300 lg:block">
            <li className="flex items-baseline gap-3">
              <span className="font-mono text-xs font-semibold tabular-nums text-blue-400">
                01
              </span>
              <span>
                මෙම දුරකථනයෙන්ම Room කේතය ස්වයංක්‍රීයව නිර්මාණය වේ.
              </span>
            </li>
            <li className="flex items-baseline gap-3 border-t border-white/8 pt-4">
              <span className="font-mono text-xs font-semibold tabular-nums text-blue-400">
                02
              </span>
              <span>
                WhatsApp, Messenger, SMS හෝ Copy Link හරහා Host Link එක අනෙක් දුරකථනයට යවන්න.
              </span>
            </li>
            <li className="flex items-baseline gap-3 border-t border-white/8 pt-4">
              <span className="font-mono text-xs font-semibold tabular-nums text-blue-400">
                03
              </span>
              <span>
                අනෙක් දුරකථනයේ Start කළ විට, නැවත කේතයක් නොමැතිව මෙතැනින් සජීවීව බලන්න.
              </span>
            </li>
          </ol>
        </div>

        <section
          aria-label="Host Link Setup"
          className="lg:col-span-7 rounded-2xl border border-white/12 bg-[#131a2a] p-6 shadow-2xl shadow-black/50 sm:p-8"
        >
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#070b14] px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-400">
                  ස්වයංක්‍රීය Room කේතය / Auto Room Code
                </p>
                <p
                  data-testid="auto-room-code"
                  className="mt-0.5 font-mono text-lg font-bold tracking-widest tabular-nums text-slate-50"
                >
                  {roomId}
                </p>
              </div>
              <button
                id="regenerateRoomBtn"
                type="button"
                onClick={handleRegenerateRoom}
                aria-label="නව Room කේතයක් සාදන්න"
                className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#1a2338] px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-[#232f4b] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>නව කේතයක්</span>
              </button>
            </div>

            <div>
              <label
                htmlFor="bgVideoUrl"
                className="mb-2 block text-sm font-semibold text-slate-200"
              >
                වීඩියෝ Link එක (Optional)
              </label>
              <input
                id="bgVideoUrl"
                type="url"
                inputMode="url"
                placeholder="https://example.com/video.mp4"
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                className="min-h-[48px] w-full rounded-xl border border-white/12 bg-[#070b14] px-4 py-3 text-base text-slate-50 placeholder:text-slate-500 transition-colors focus:border-blue-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
              />
            </div>

            {!isPrivatePreview && !validCustomBase && (
              <div className="flex justify-end">
                <button
                  id="toggleExternalHostBtn"
                  type="button"
                  onClick={() => setPreferCustomPanel((prev) => !prev)}
                  className="cursor-pointer text-xs font-medium text-blue-400 underline-offset-2 hover:underline"
                >
                  {preferCustomPanel
                    ? "Public Hosting විකල්ප වසන්න"
                    : "වෙනත් Public Host / Standalone HTML භාවිතා කරන්න"}
                </button>
              </div>
            )}

            {(isPrivatePreview || Boolean(validCustomBase) || preferCustomPanel) && (
              <div
                data-testid="private-preview-warning"
                className="rounded-xl border border-amber-400/35 bg-amber-950/35 p-3.5 text-xs leading-relaxed text-amber-100"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <p>
                      <strong className="font-semibold text-white">
                        Google 403 / 404 නොමැතිව ඕනෑම දුරකථනයකින් විවෘත කිරීමට:
                      </strong>{" "}
                      1) <code className="font-mono text-amber-300">index.html</code> Download කරන්න (දුරකථනයෙන් කෙලින්ම Open නොකරන්න).{" "}
                      2) <strong className="font-semibold text-white">Ship.page</strong> හෝ{" "}
                      <strong className="font-semibold text-white">Tiiny.host</strong> විවෘත කර Download වූ{" "}
                      <code className="font-mono text-amber-300">index.html</code> ගොනුව Upload කර ලැබෙන{" "}
                      <code className="font-mono text-amber-300">https://...</code> Link එක පහතින් ඇතුළත් කරන්න (නැතිනම් දෙපැත්තෙම එකම Google ගිණුමෙන් Sign-in වන්න).
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        id="downloadStandaloneBtn"
                        type="button"
                        onClick={handleDownloadStandalone}
                        className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-400"
                      >
                        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>1. index.html Download</span>
                      </button>
                      <button
                        id="copyStandaloneHtmlBtn"
                        type="button"
                        onClick={() => void handleCopyStandaloneHtml()}
                        className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-950/70 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-900/70"
                      >
                        <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Copy HTML</span>
                      </button>
                      <a
                        id="openTiinyHostBtn"
                        href="https://tiiny.host"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-950/70 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-900/70"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>2. Tiiny.host</span>
                      </a>
                      <a
                        id="openShipPageBtn"
                        href="https://ship.page"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-950/70 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-900/70"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Ship.page</span>
                      </a>
                    </div>
                    <div>
                      <label
                        htmlFor="customPublicBaseUrl"
                        className="mb-1 block text-[11px] font-medium text-amber-200/90"
                      >
                        3. ලැබුණු Public HTTPS Link එක මෙතන Paste කරන්න
                      </label>
                      <input
                        id="customPublicBaseUrl"
                        type="url"
                        inputMode="url"
                        placeholder="https://your-link.ship.page/"
                        value={customBaseInput}
                        onChange={(e) => handleCustomBaseChange(e.target.value)}
                        className="min-h-[40px] w-full rounded-lg border border-amber-300/30 bg-[#070b14] px-3 py-2 text-xs text-slate-50 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div
              data-testid="invite-url-preview"
              className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-[#0b101d] px-3.5 py-2.5 text-xs text-slate-300"
            >
              <Link2 className="h-4 w-4 shrink-0 text-blue-400" aria-hidden="true" />
              <span className="truncate font-mono">{hostInviteUrl}</span>
            </div>

            <div>
              <p className="mb-2.5 text-xs font-semibold text-slate-400">
                Host දුරකථනයට Link එක යවන්න (Send Host Link)
              </p>
              <div className="grid grid-cols-2 gap-3">
                <button
                  id="shareWhatsAppBtn"
                  type="button"
                  onClick={handleWhatsAppShare}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#1c263e] px-4 py-3 text-sm font-semibold text-slate-100 transition-all duration-150 hover:bg-[#253352] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>WhatsApp</span>
                </button>

                <button
                  id="shareMessengerBtn"
                  type="button"
                  onClick={handleMessengerShare}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#1c263e] px-4 py-3 text-sm font-semibold text-slate-100 transition-all duration-150 hover:bg-[#253352] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Share2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Messenger</span>
                </button>

                <button
                  id="shareSmsBtn"
                  type="button"
                  onClick={handleSmsShare}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#1c263e] px-4 py-3 text-sm font-semibold text-slate-100 transition-all duration-150 hover:bg-[#253352] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>SMS</span>
                </button>

                <button
                  id="copyInviteBtn"
                  type="button"
                  onClick={handleCopyLink}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#1c263e] px-4 py-3 text-sm font-semibold text-slate-100 transition-all duration-150 hover:bg-[#253352] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedRecently ? (
                    <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>Copy Link</span>
                </button>
              </div>
            </div>

            <div className="space-y-3 border-t border-white/10 pt-5">
              <a
                id="openViewerBtn"
                href={viewerUrl}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white transition-all duration-150 hover:bg-blue-700 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap"
              >
                <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>සජීවීව බලන්න (Open Viewer)</span>
              </a>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  id="downloadReadmeBtn"
                  type="button"
                  disabled={downloadingKey !== null}
                  onClick={() =>
                    void handleDownloadServerFile(
                      "readme",
                      "/api/download/readme",
                      "README.md",
                      "README.md Downloads වෙත save විය!"
                    )
                  }
                  className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#0b101d] px-2.5 py-2.5 text-[11px] font-semibold text-slate-200 transition-colors hover:bg-[#1a2338] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-60 whitespace-nowrap sm:px-3 sm:text-xs"
                >
                  <Download className="h-3.5 w-3.5 shrink-0 text-blue-400" aria-hidden="true" />
                  <span>
                    {downloadingKey === "readme"
                      ? "Loading..."
                      : "README.md (විස්තර)"}
                  </span>
                </button>

                <button
                  id="downloadFlutterZipBtn"
                  type="button"
                  disabled={downloadingKey !== null}
                  onClick={() =>
                    void handleDownloadServerFile(
                      "zip",
                      "/api/download/flutter-zip",
                      "background_cam_app.zip",
                      "background_cam_app.zip Downloads වෙත save විය!"
                    )
                  }
                  className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#0b101d] px-2.5 py-2.5 text-[11px] font-semibold text-slate-200 transition-colors hover:bg-[#1a2338] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-60 whitespace-nowrap sm:px-3 sm:text-xs"
                >
                  <Download className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                  <span>
                    {downloadingKey === "zip"
                      ? "Loading..."
                      : "Flutter App (.zip)"}
                  </span>
                </button>
              </div>

              <button
                id="openDocsModalBtn"
                type="button"
                onClick={() => void handleOpenDocsModal("readme")}
                className="flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#0b101d]/70 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-[#1a2338] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-blue-400" aria-hidden="true" />
                <span>App විස්තර (README) සහ Flutter කේත මෙතනින් බලන්න / Copy කරන්න</span>
              </button>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  id="shareToAppsBtn"
                  type="button"
                  onClick={() => void handleShareDocs()}
                  className="flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-blue-400/25 bg-blue-950/35 px-2.5 py-2 text-[11px] font-semibold text-blue-200 transition-colors hover:bg-blue-900/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap sm:px-3 sm:text-xs"
                >
                  <Share2 className="h-3.5 w-3.5 shrink-0 text-blue-400" aria-hidden="true" />
                  <span>Google Chat / Share</span>
                </button>

                <button
                  id="sendToGeminiBtn"
                  type="button"
                  onClick={() => void handleSendToGemini()}
                  className="flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-indigo-400/25 bg-indigo-950/35 px-2.5 py-2 text-[11px] font-semibold text-indigo-200 transition-colors hover:bg-indigo-900/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 whitespace-nowrap sm:px-3 sm:text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-indigo-400" aria-hidden="true" />
                  <span>Copy &amp; Open Gemini</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      {docsOpen && (
        <div
          id="docsModal"
          role="dialog"
          aria-modal="true"
          aria-label="README and Flutter Project Files"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-6"
        >
          <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#111827] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2">
                <button
                  id="tabDocsReadmeBtn"
                  type="button"
                  onClick={() => setDocsTab("readme")}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    docsTab === "readme"
                      ? "bg-blue-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  README.md (විස්තර)
                </button>
                <button
                  id="tabDocsFlutterBtn"
                  type="button"
                  onClick={() => setDocsTab("flutter")}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    docsTab === "flutter"
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  Flutter Files
                </button>
              </div>
              <button
                id="closeDocsModalBtn"
                type="button"
                aria-label="Close"
                onClick={() => setDocsOpen(false)}
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-slate-800 text-slate-200 hover:bg-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              {docsLoading && (
                <p className="py-8 text-center text-xs text-slate-400">
                  විස්තර පූරණය වෙමින් පවතී...
                </p>
              )}

              {!docsLoading && docsError && (
                <div className="rounded-xl border border-red-400/30 bg-red-950/40 p-4 text-center text-xs text-red-200">
                  {docsError}
                </div>
              )}

              {!docsLoading && !docsError && docsBundle && docsTab === "readme" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-blue-300">
                      README.md
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        id="copyReadmeTextBtn"
                        type="button"
                        onClick={() =>
                          void handleCopyDocText(docsBundle.readme, "README.md")
                        }
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copy README</span>
                      </button>
                      <button
                        id="shareReadmeModalBtn"
                        type="button"
                        onClick={() => void handleShareDocs()}
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-blue-400/30 bg-blue-950/60 px-3 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-900/60"
                      >
                        <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Share</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleDownloadServerFile(
                            "readme",
                            "/api/download/readme",
                            "README.md",
                            "README.md Downloads වෙත save විය!"
                          )
                        }
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-[58dvh] overflow-auto rounded-xl border border-white/10 bg-[#070b14] p-3.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-slate-200">
                    {docsBundle.readme}
                  </pre>
                </div>
              )}

              {!docsLoading && !docsError && docsBundle && docsTab === "flutter" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/25 bg-emerald-950/30 px-3.5 py-2.5">
                    <span className="text-xs font-medium text-emerald-200">
                      background_cam_app ({docsBundle.files.length} files)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownloadServerFile(
                          "zip",
                          "/api/download/flutter-zip",
                          "background_cam_app.zip",
                          "background_cam_app.zip Downloads වෙත save විය!"
                        )
                      }
                      className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download .zip</span>
                    </button>
                  </div>

                  {docsBundle.files.map((file) => (
                    <div
                      key={file.path}
                      className="rounded-xl border border-white/10 bg-[#070b14] p-3"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <code className="truncate font-mono text-[11px] font-semibold text-emerald-300">
                          {file.path}
                        </code>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyDocText(file.content, file.path)
                          }
                          className="inline-flex min-h-[30px] shrink-0 cursor-pointer items-center gap-1 rounded-md border border-white/12 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                        >
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          <span>Copy</span>
                        </button>
                      </div>
                      <pre className="max-h-48 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre text-slate-300">
                        {file.content}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
