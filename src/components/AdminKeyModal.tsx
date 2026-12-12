import { useState } from "react";
import { Check, Copy, KeyRound, Shield, X } from "lucide-react";
import { copyText } from "../utils/clipboard";
import {
  ADMIN_PIN,
  generateLicenseKey,
  type LicensePlanType,
} from "../utils/license";

interface AdminKeyModalProps {
  open: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
}

export function AdminKeyModal({ open, onClose, onToast }: AdminKeyModalProps) {
  const [pinInput, setPinInput] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [pinError, setPinError] = useState("");
  const [generatedKey, setGeneratedKey] = useState("");
  const [generatedPlan, setGeneratedPlan] = useState<string>("");
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleVerifyPin = () => {
    if (pinInput.trim() === ADMIN_PIN) {
      setUnlocked(true);
      setPinError("");
      setPinInput("");
    } else {
      setPinError("වැරදි Admin PIN අංකයකි");
    }
  };

  const handleGenerate = (plan: LicensePlanType, days: number) => {
    const key = generateLicenseKey(plan, days);
    setGeneratedKey(key);
    setGeneratedPlan(plan);
    setCopied(false);
  };

  const handleCopy = async () => {
    if (!generatedKey) return;
    const ok = await copyText(generatedKey);
    if (ok) {
      setCopied(true);
      onToast(`License Key (${generatedPlan}) Copy කළා!`);
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      onToast("Copy කිරීම අසාර්ථකයි");
    }
  };

  const handleClose = () => {
    setPinInput("");
    setPinError("");
    onClose();
  };

  return (
    <div
      id="adminKeyModal"
      role="dialog"
      aria-modal="true"
      aria-label="Admin License Key Generator"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#111827] p-5 shadow-2xl sm:p-6">
        <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h2 className="text-sm font-bold text-white sm:text-base">
              Admin Key Generator
            </h2>
          </div>
          <button
            id="closeAdminModalBtn"
            type="button"
            aria-label="Close Admin Panel"
            onClick={handleClose}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-slate-800 text-slate-200 hover:bg-slate-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {!unlocked ? (
          <div className="space-y-3">
            <label
              htmlFor="adminPinInput"
              className="block text-xs font-medium text-slate-300"
            >
              Admin PIN ඇතුළත් කරන්න
            </label>
            <input
              id="adminPinInput"
              type="password"
              inputMode="numeric"
              maxLength={8}
              placeholder="PIN"
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value);
                if (pinError) setPinError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleVerifyPin();
              }}
              className="min-h-[46px] w-full rounded-xl border border-white/15 bg-[#070b14] px-3.5 py-2 font-mono text-base tracking-widest text-white focus:border-amber-400 focus:outline-none"
            />
            {pinError && (
              <p className="text-xs text-red-300" role="alert">
                {pinError}
              </p>
            )}
            <button
              id="unlockAdminBtn"
              type="button"
              onClick={handleVerifyPin}
              className="flex min-h-[46px] w-full cursor-pointer items-center justify-center rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              Unlock Admin Panel
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-slate-300">
              පාරිභෝගිකයින් සඳහා නව License Key එකක් සාදන්න:
            </p>
            <div className="grid grid-cols-3 gap-2">
              <button
                id="genKey1MBtn"
                type="button"
                onClick={() => handleGenerate("1M", 30)}
                className="flex min-h-[44px] cursor-pointer flex-col items-center justify-center rounded-xl border border-white/15 bg-slate-800 px-2 py-2 text-xs font-bold text-white hover:bg-slate-700"
              >
                <span>1M</span>
                <span className="text-[10px] font-normal text-slate-400">
                  30 Days
                </span>
              </button>
              <button
                id="genKey1YBtn"
                type="button"
                onClick={() => handleGenerate("1Y", 365)}
                className="flex min-h-[44px] cursor-pointer flex-col items-center justify-center rounded-xl border border-blue-400/35 bg-blue-950/60 px-2 py-2 text-xs font-bold text-blue-200 hover:bg-blue-900/60"
              >
                <span>1Y</span>
                <span className="text-[10px] font-normal text-blue-300">
                  365 Days
                </span>
              </button>
              <button
                id="genKeyLTBtn"
                type="button"
                onClick={() => handleGenerate("LT", 36500)}
                className="flex min-h-[44px] cursor-pointer flex-col items-center justify-center rounded-xl border border-emerald-400/35 bg-emerald-950/60 px-2 py-2 text-xs font-bold text-emerald-200 hover:bg-emerald-900/60"
              >
                <span>LT</span>
                <span className="text-[10px] font-normal text-emerald-300">
                  Lifetime
                </span>
              </button>
            </div>

            {generatedKey && (
              <div className="space-y-2.5 rounded-xl border border-white/15 bg-[#070b14] p-3.5">
                <div className="flex items-center gap-2 text-[11px] font-medium text-slate-400">
                  <KeyRound className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  <span>Generated {generatedPlan} Key</span>
                </div>
                <p
                  id="generatedLicenseKeyText"
                  className="font-mono text-sm font-bold tracking-wider break-all text-emerald-300"
                >
                  {generatedKey}
                </p>
                <button
                  id="copyGeneratedKeyBtn"
                  type="button"
                  onClick={() => void handleCopy()}
                  className="flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  {copied ? (
                    <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{copied ? "Copied!" : "Copy License Key"}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
