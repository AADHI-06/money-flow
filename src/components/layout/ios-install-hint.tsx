"use client";

import { Share, SquarePlus, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/config/app";

const DISMISSED_KEY = "money-flow:ios-install-hint-dismissed";

function isIOS(): boolean {
  const ua = navigator.userAgent;
  // iPadOS 13+ reports itself as a Mac; touch support gives it away.
  return (
    /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  );
}

function isInstalled(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function wasDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

const subscribe = () => () => {};
const shouldShowOnClient = () => isIOS() && !isInstalled() && !wasDismissed();
const shouldShowOnServer = () => false;

/**
 * iOS has no install prompt, so tell iPhone/iPad users how to add the app to
 * the home screen. Hidden once installed or dismissed. Android and desktop
 * browsers offer their own install prompt from the web app manifest.
 */
export function IosInstallHint() {
  const shouldShow = useSyncExternalStore(
    subscribe,
    shouldShowOnClient,
    shouldShowOnServer,
  );
  const [dismissed, setDismissed] = useState(false);

  if (!shouldShow || dismissed) return null;

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Storage can be unavailable (private mode); hiding for this visit is enough.
    }
  }

  return (
    <Alert role="status" className="mb-6">
      <SquarePlus aria-hidden />
      <AlertTitle>Install {APP_NAME} on this device</AlertTitle>
      <AlertDescription>
        Tap <Share className="inline size-3.5 align-[-2px]" aria-label="Share" /> Share,
        then <span className="font-medium text-foreground">Add to Home Screen</span>.
      </AlertDescription>
      <AlertAction>
        <Button variant="ghost" size="icon-xs" onClick={dismiss} aria-label="Dismiss">
          <X />
        </Button>
      </AlertAction>
    </Alert>
  );
}
