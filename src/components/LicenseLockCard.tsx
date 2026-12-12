import { useRef, useState } from "react";
import { KeyRound, Lock, MessageCircle, ShieldCheck } from "lucide-react";
import {
  BUY_LICENSE_WHATSAPP_URL,
  storeLicenseKey,
  type LicenseValidationResult,
} from "../utils/license";

interface LicenseLockCardProps {
  onActivated: (result: LicenseValidationResult) => void;
  onOpenAdmin: () => void;
  onToast: (message: string) => void;
  roomId?: string;
}

export function LicenseLockCard({
  onActivated,
  onOpenAdmin,
  onToast,
  roomId,
}: LicenseLockCardProps) {
  const [licenseInput, setLicenseInput] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const tapCountRef = useRef(0);
  const lastTapAtRef = useRef(0);

  const handleActivate = () => {
    const res = storeLicenseKey(licenseInput);
    if (!res.valid) {
      setErrorMsg(
        "වැරදි හෝ කල් ඉකුත් වූ License Key එකකි (Invalid or Expired Key)"
      );
      onToast("වැරදි හෝ කල් ඉකුත් වූ License Key එකකි");
      return;
    }
    setErrorMsg("");
    onToast(`CamGuard Pro සක්‍රීයයි! (${res.planType} • ${res.expiryDate})`);
    onActivated(res);
  };

  const handleFooterTap = () => {
    const now = Date.now();
    if (now - lastTapAtRef.current > 2000) {
      tapCountRef.current = 0;
    }
    lastTapAtRef.current = now;
    tapCountRef.current += 1;
    if (tapCountRef.current >= 5) {
      tapCountRef.current = 0;
      onOpenAdmin();
    }
  };

  return (
    <main
      id="licenseLockScreen"
      data-testid="license-lock-screen"
      className="flex min-h-dvh w-full flex-col items-center justify-center overflow-y-auto bg-[#0b0f19] px-4 py-8"
      style={{
        backgroundImage:
          "radial-gradient(circle at top, rgba(59, 130, 246, 0.28) 0%, #0b0f19 65%)",
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#131a2a] p-6 shadow-2xl shadow-black/70 sm:p-7">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-600/20 text-blue-400 ring-1 ring-blue-400/35">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-white sm:text-xl">
              Activate CamGuard Pro
            </h1>
            <p className="text-xs text-slate-400">
              {roomId
                ? `Room ${roomId} • Host Camera & Screen Unlock`
                : "Host Camera & Screen Mode සක්‍රීය කරන්න"}
            </p>
          </div>
        </div>

        <p className="mb-4 text-xs leading-relaxed text-slate-300">
          Host කැමරාව සහ තිරය බෙදාගැනීම ආරම්භ කිරීමට වලංගු License Key එකක්
          ඇතුළත් කරන්න. (Viewer නැරඹීම සම්පූර්ණයෙන් නොමිලේ!)
        </p>

        <div className="space-y-3">
          <div>
            <label
              htmlFor="licenseKeyInput"
              className="mb-1.5 block text-xs font-semibold text-slate-200"
            >
              License Key
            </label>
            <input
              id="licenseKeyInput"
              type="text"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="CGPRO-1Y-20271231-A1B2"
              value={licenseInput}
              onChange={(e) => {
                setLicenseInput(e.target.value.toUpperCase());
                if (errorMsg) setErrorMsg("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  handleActivate();
                }
              }}
              className="min-h-[48px] w-full rounded-xl border border-white/15 bg-[#070b14] px-3.5 py-2.5 font-mono text-sm tracking-wider text-white uppercase placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          {errorMsg && (
            <p
              id="licenseErrorMsg"
              role="alert"
              className="rounded-lg border border-red-400/30 bg-red-950/45 px-3 py-2 text-xs text-red-200"
            >
              {errorMsg}
            </p>
          )}

          <button
            id="activateLicenseBtn"
            type="button"
            onClick={handleActivate}
            className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-blue-700 active:scale-[0.99]"
          >
            <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Activate License</span>
          </button>

          <a
            id="buyLicenseWhatsAppBtn"
            href={BUY_LICENSE_WHATSAPP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-950/40 px-4 py-2.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-900/50 sm:text-sm"
          >
            <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Buy License / මිලදී ගන්න (WhatsApp)</span>
          </a>
        </div>

        <div className="mt-5 flex items-center justify-center border-t border-white/10 pt-4">
          <button
            id="lockFooterVersionBtn"
            type="button"
            onClick={handleFooterTap}
            className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-slate-300"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
            <span>CamGuard Pro v2.0 • Commercial Edition</span>
          </button>
        </div>
      </div>
    </main>
  );
}
