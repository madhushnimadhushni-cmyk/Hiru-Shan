import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  Link2,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  Share2,
} from "lucide-react";
import { copyText, triggerExternalUri } from "../utils/clipboard";
import {
  buildHostInviteUrl,
  buildSmsInviteHref,
  buildViewerUrl,
  buildWhatsAppShareUrl,
  generateRoomId,
  resolveBaseUrl,
} from "../utils/shareSession";

interface SetupViewProps {
  onToast: (message: string) => void;
}

export function SetupView({ onToast }: SetupViewProps) {
  const [roomId, setRoomId] = useState(() => generateRoomId());
  const [videoUrl, setVideoUrl] = useState("");
  const [copiedRecently, setCopiedRecently] = useState(false);

  const baseUrl = useMemo(() => resolveBaseUrl(), []);

  const hostInviteUrl = useMemo(
    () => buildHostInviteUrl(baseUrl, roomId, videoUrl),
    [baseUrl, roomId, videoUrl]
  );

  const viewerUrl = useMemo(
    () => buildViewerUrl(baseUrl, roomId, false),
    [baseUrl, roomId]
  );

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
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    const copied = await copyText(message);
    onToast(
      copied
        ? "Link එක Copy කළා. Messenger එකට Paste කරන්න."
        : "Link එක Copy කළ නොහැකි වුණා"
    );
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
          <h1 className="font-display text-[1.7rem] font-bold tracking-[-0.01em] text-slate-50 sm:text-4xl">
            Screen &amp; Camera Share
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-300 sm:text-base">
            Host Link එක යවා මෙම දුරකථනයෙන්ම සජීවීව නරඹන්න
          </p>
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
                className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#1a2338] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-[#232f4b] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" />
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
                placeholder="https://example.com"
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                className="min-h-[48px] w-full rounded-xl border border-white/12 bg-[#070b14] px-4 py-3 text-base text-slate-50 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-[#0b101d] px-3.5 py-2.5 text-xs text-slate-300">
              <Link2 className="h-4 w-4 shrink-0 text-blue-400" />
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
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#1c263e] px-4 py-3 text-sm font-semibold text-slate-100 hover:bg-[#253352] cursor-pointer"
                >
                  <MessageCircle className="h-4 w-4 shrink-0" />
                  <span>WhatsApp</span>
                </button>

                <button
                  id="shareMessengerBtn"
                  type="button"
                  onClick={handleMessengerShare}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#1c263e] px-4 py-3 text-sm font-semibold text-slate-100 hover:bg-[#253352] cursor-pointer"
                >
                  <Share2 className="h-4 w-4 shrink-0" />
                  <span>Messenger</span>
                </button>

                <button
                  id="shareSmsBtn"
                  type="button"
                  onClick={handleSmsShare}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#1c263e] px-4 py-3 text-sm font-semibold text-slate-100 hover:bg-[#253352] cursor-pointer"
                >
                  <MessageSquare className="h-4 w-4 shrink-0" />
                  <span>SMS</span>
                </button>

                <button
                  id="copyInviteBtn"
                  type="button"
                  onClick={handleCopyLink}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#1c263e] px-4 py-3 text-sm font-semibold text-slate-100 hover:bg-[#253352] cursor-pointer"
                >
                  {copiedRecently ? (
                    <Check className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4 shrink-0" />
                  )}
                  <span>Copy Link</span>
                </button>
              </div>
            </div>

            <div className="border-t border-white/10 pt-5">
              <a
                id="openViewerBtn"
                href={viewerUrl}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700"
              >
                <Eye className="h-4 w-4 shrink-0" />
                <span>සජීවීව බලන්න (Open Viewer)</span>
              </a>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
