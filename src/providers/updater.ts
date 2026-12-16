import { isTauriDesktopRuntime } from "./dspWebview";

export type UpdateCheckResult =
  | { status: "up-to-date" }
  | { status: "available"; version: string; body?: string; install: () => Promise<void> }
  | { status: "unavailable"; reason: string };

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  if (!isTauriDesktopRuntime()) {
    return { status: "unavailable", reason: "Auto-updates only run in the desktop app." };
  }
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const { relaunch } = await import("@tauri-apps/plugin-process");
    const update = await check();
    if (!update) {
      return { status: "up-to-date" };
    }
    return {
      status: "available",
      version: update.version,
      body: update.body || undefined,
      install: async () => {
        await update.downloadAndInstall();
        await relaunch();
      },
    };
  } catch (err) {
    return {
      status: "unavailable",
      reason: err instanceof Error ? err.message : "Could not check for updates.",
    };
  }
}
